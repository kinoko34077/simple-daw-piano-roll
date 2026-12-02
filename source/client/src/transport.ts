import { useEffect, useRef, useState, type RefObject } from "react";
import type { Project } from "./project";
import { TOTAL_STEPS, freqOf } from "./timeline";
import { makePlan, positionAt, eventsIn, envelopeTimes, type Plan, type Range } from "./playback";
import { createVoice, releaseVoice, playbackGain, scrubGain, type Voice } from "./audio";

type TransportInputs = {
  project: Project;
  projectRef: RefObject<Project>;
  loop: boolean;
  loopRange: Range | null;
  metroOn: boolean;
  volume: number;
  scrubAudition: boolean;
};

// Owns audio resources and the transport clock. The roll supplies user
// intent and reads display state; it never schedules or releases voices.
export function useTransport({ project, projectRef, loop, loopRange, metroOn, volume, scrubAudition }: TransportInputs) {
  const [playing, setPlaying] = useState(false);
  const [playStep, setPlayStep] = useState(0);
  const [scrubIds, setScrubIds] = useState<string[]>([]);
  const playStepRef = useRef(0);
  const scrubbing = useRef(false);

  // ---------- audio ----------
  const actxRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const activeOscRef = useRef<Set<OscillatorNode>>(new Set());
  // Hold-to-audition voice: sounds only while the pointer is held down, its
  // frequency follows the note under the drag, and it stops the moment the
  // pointer is released (no fixed length, no sustain/release tail).
  const voiceRef = useRef<Voice | null>(null);
  const [audioError, setAudioError] = useState(false);
  const playRef = useRef<{
    startCtx: number;
    plan: Plan;
    scheduled: number;
    resumeAt: number;
    timer: number;
    raf: number;
  } | null>(null);

  const ensureAudio = () => {
    try {
    if (!actxRef.current || actxRef.current.state === "closed") {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      actxRef.current = new AC();
      masterRef.current = actxRef.current.createGain();
      masterRef.current.gain.value = volume * 0.9;
      masterRef.current.connect(actxRef.current.destination);
    }
    const ctx = actxRef.current;
    if (ctx.state !== "running") void ctx.resume().then(() => setAudioError(false)).catch(() => {
      if (actxRef.current === ctx) { stopPlay(false); setAudioError(true); }
    });
    else setAudioError(false);
    return ctx;
    } catch { setAudioError(true); return null; }
  };

  useEffect(() => {
    if (masterRef.current && actxRef.current) {
      masterRef.current.gain.setTargetAtTime(volume * 0.9, actxRef.current.currentTime, 0.02);
    }
  }, [volume]);

  const tone = (midi: number, cents: number, when: number, dur: number, vol = 0.5) => {
    const ctx = actxRef.current;
    const master = masterRef.current;
    if (!ctx || !master) return;
    const { osc, gain: g } = createVoice(ctx, master, "sawtooth", freqOf(midi, cents), o => activeOscRef.current.delete(o));
    const { attack, release } = envelopeTimes(dur);
    const floor = Math.min(0.0001, vol * 0.01);
    g.gain.setValueAtTime(floor, when);
    g.gain.exponentialRampToValueAtTime(vol, when + attack);
    g.gain.setValueAtTime(vol, when + dur - release);
    g.gain.exponentialRampToValueAtTime(floor, when + dur);
    osc.start(when);
    osc.stop(when + dur);
    activeOscRef.current.add(osc);
  };

  // Metronome click: a short square blip, deliberately NOT the saw
  // voice. The bar's first beat is higher and stronger (accent). It
  // runs through the master gain, so it follows the volume slider and
  // stays modest. Playback guide only — never recorded or exported.
  const metroClick = (accent: boolean, when: number) => {
    const ctx = actxRef.current;
    const master = masterRef.current;
    if (!ctx || !master) return;
    const { osc, gain: g } = createVoice(ctx, master, "square", accent ? 1960 : 1318, o => activeOscRef.current.delete(o));
    const peak = accent ? 0.2 : 0.12;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(peak, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
    osc.start(when);
    osc.stop(when + 0.06);
    activeOscRef.current.add(osc);
  };

  const stopPreview = () => {
    const v = voiceRef.current;
    if (!v) return;
    voiceRef.current = null;
    const ctx = actxRef.current;
    if (!ctx) return;
    releaseVoice(ctx, v, 0.003);
  };

  const startPreview = (midi: number, cents: number) => {
    const ctx = ensureAudio();
    if (!ctx) return;
    stopPreview();
    const master = masterRef.current;
    if (!master) return;
    const { osc, gain: g } = createVoice(ctx, master, "sawtooth", freqOf(midi, cents));
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.006);
    osc.start();
    voiceRef.current = { osc, gain: g };
  };

  const updatePreview = (midi: number, cents: number) => {
    const v = voiceRef.current;
    const ctx = actxRef.current;
    if (!v || !ctx) return;
    v.osc.frequency.setTargetAtTime(freqOf(midi, cents), ctx.currentTime, 0.008);
  };

  // ---------- scrub audition ----------
  // While the ruler is scrubbed, the notes under the position sound as a
  // held audition (saw, cents applied): a note starts once when the
  // scrub position enters it, keeps sounding while the position stays
  // inside it, and stops the moment the position leaves it or the finger
  // lifts — no fixed-length sustain, and no retrigger while wiggling
  // inside the same note (leaving and re-entering re-arms it). Chords
  // sound together, and sounding notes are highlighted via scrubIds.
  const scrubVoicesRef = useRef(new Map<string, Voice>());

  const stopScrubVoice = (id: string) => {
    const v = scrubVoicesRef.current.get(id);
    if (!v) return;
    scrubVoicesRef.current.delete(id);
    const ctx = actxRef.current;
    if (!ctx) return;
    releaseVoice(ctx, v, 0.004);
  };

  const stopScrubAudition = () => {
    for (const id of [...scrubVoicesRef.current.keys()]) stopScrubVoice(id);
    setScrubIds((prev) => (prev.length === 0 ? prev : []));
  };

  const updateScrubAudition = (pos: number) => {
    if (!scrubAudition) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    const master = masterRef.current;
    if (!master) return;
    const active = projectRef.current.notes.filter(
      (n) => pos >= n.start && pos < n.start + n.duration,
    );
    const activeIds = new Set(active.map((n) => n.id));
    for (const id of [...scrubVoicesRef.current.keys()]) {
      if (!activeIds.has(id)) stopScrubVoice(id);
    }
    const level = scrubGain(active.length);
    for (const n of active) {
      const existing = scrubVoicesRef.current.get(n.id);
      if (existing) {
        existing.gain.gain.cancelScheduledValues(ctx.currentTime);
        existing.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.004);
        continue;
      }
      const { osc, gain: g } = createVoice(ctx, master, "sawtooth", freqOf(n.midi, n.cents));
      const t = ctx.currentTime;
      g.gain.setValueAtTime(Math.min(0.0001, level * 0.01), t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.006);
      osc.start();
      scrubVoicesRef.current.set(n.id, { osc, gain: g });
    }
    setScrubIds(prev => prev.length === activeIds.size && prev.every(id => activeIds.has(id)) ? prev : [...activeIds]);
  };

  // Turning scrub audition off (or unmounting) silences it immediately.
  useEffect(() => {
    if (!scrubAudition) stopScrubAudition();
  }, [scrubAudition]);

  // ---------- playback ----------
  const silenceScheduled = () => {
    for (const o of activeOscRef.current) {
      try { o.stop(); } catch { /* already stopped */ }
    }
    activeOscRef.current.clear();
  };
  const cancelPlayback = () => {
    const p = playRef.current;
    playRef.current = null;
    if (p) {
      window.clearInterval(p.timer);
      cancelAnimationFrame(p.raf);
    }
    silenceScheduled();
  };
  const stopPlay = (reset: boolean) => {
    cancelPlayback();
    stopPreview();
    stopScrubAudition();
    scrubbing.current = false;
    setPlaying(false);
    if (reset) {
      playStepRef.current = 0;
      setPlayStep(0);
    }
  };

  const startPlay = (fromStep: number, lead = 0.02) => {
    const ctx = ensureAudio();
    if (!ctx) return;
    cancelPlayback();
    const plan = makePlan(projectRef.current, loop, loopRange, fromStep, metroOn);
    const level = playbackGain(plan);
    const state = {
      startCtx: ctx.currentTime + lead,
      plan,
      scheduled: plan.start,
      resumeAt: plan.start,
      timer: 0,
      raf: 0,
    };
    playRef.current = state;
    playStepRef.current = plan.start;
    setPlayStep(plan.start);
    const absoluteNow = () => plan.start + Math.max(0, ctx.currentTime - state.startCtx) / plan.secondsPerStep;

    const schedule = () => {
      if (playRef.current !== state) return;
      const now = absoluteNow();
      if (!plan.loop && now >= plan.range.end) { stopPlay(true); return; }
      // Do not replay missed history after a suspended/backgrounded tab.
      if (state.scheduled < now - 0.05 / plan.secondsPerStep) {
        silenceScheduled();
        state.scheduled = now;
        state.resumeAt = now;
      }
      const horizon = plan.start + (ctx.currentTime + 0.18 - state.startCtx) / plan.secondsPerStep;
      if (horizon <= state.scheduled) return;
      for (const event of eventsIn(plan, state.scheduled, horizon, state.resumeAt)) {
        const when = state.startCtx + (event.at - plan.start) * plan.secondsPerStep;
        if (event.kind === "click") {
          if (when >= ctx.currentTime - 0.01) metroClick(event.accent, Math.max(when, ctx.currentTime));
        } else {
          const until = state.startCtx + (event.end - plan.start) * plan.secondsPerStep;
          const start = Math.max(when, ctx.currentTime);
          if (until > start) tone(event.midi, event.cents, start, until - start, level);
        }
      }
      state.scheduled = horizon;
    };

    const tick = () => {
      if (playRef.current !== state) return;
      const now = absoluteNow();
      if (!plan.loop && now >= plan.range.end) { stopPlay(true); return; }
      const pos = positionAt(plan, now);
      playStepRef.current = pos;
      setPlayStep(pos);
      state.raf = requestAnimationFrame(tick);
    };
    schedule();
    state.timer = window.setInterval(schedule, 25);
    state.raf = requestAnimationFrame(tick);
    setPlaying(true);
  };

  // All playback-affecting changes use the same clock and applied plan.
  // Memo-only edits and inactive loop range edits do not interrupt playback.
  const appliedRange = loop ? loopRange : null;
  useEffect(() => {
    const p = playRef.current;
    const ctx = actxRef.current;
    if (!p || !ctx || scrubbing.current) return;
    const pos = positionAt(p.plan, p.plan.start + Math.max(0, ctx.currentTime - p.startCtx) / p.plan.secondsPerStep);
    startPlay(pos);
  }, [project.notes, project.bpm, loop, appliedRange, metroOn]);

  const togglePlay = () => {
    if (playing) stopPlay(false);
    else startPlay(playStepRef.current);
  };

  const seekTo = (s: number) => {
    const v = Math.min(TOTAL_STEPS, Math.max(0, s));
    playStepRef.current = v;
    setPlayStep(v);
  };
  const beginScrub = (step: number) => {
    scrubbing.current = true;
    if (playing) cancelPlayback();
    seekTo(step);
    updateScrubAudition(step);
  };
  const moveScrub = (step: number) => {
    if (!scrubbing.current) return;
    seekTo(step);
    updateScrubAudition(step);
  };
  const finishScrub = () => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    stopScrubAudition();
    if (playing) startPlay(playStepRef.current);
  };

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== "hidden") return;
      if (scrubbing.current) stopPlay(false);
      else { stopPreview(); stopScrubAudition(); }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stopPlay(true);
      const ctx = actxRef.current;
      actxRef.current = null; masterRef.current = null;
      if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
    };
  }, []);

  return { playing, playStep, scrubIds, audioError, currentPosition: () => playStepRef.current,
    togglePlay, stopPlay, startPreview, updatePreview, stopPreview, beginScrub, moveScrub, finishScrub };
}
