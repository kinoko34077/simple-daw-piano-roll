import type { Plan } from "./playback";

export type Voice = { osc: OscillatorNode; gain: GainNode };
export function createVoice(ctx: BaseAudioContext, master: AudioNode, type: OscillatorType, hz: number, onEnd?: (osc: OscillatorNode) => void): Voice {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = hz;
  const gain = ctx.createGain();
  osc.connect(gain).connect(master);
  osc.onended = () => { osc.disconnect(); gain.disconnect(); onEnd?.(osc); };
  return { osc, gain };
}

export function releaseVoice(ctx: BaseAudioContext, voice: Voice, decay: number) {
  const t = ctx.currentTime;
  try {
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setTargetAtTime(0.0001, t, decay);
    voice.osc.stop(t + 0.03);
  } catch { /* already stopped */ }
}

// A constant note gain within a playback plan preserves the relative
// loudness of simultaneous notes. Reserve headroom for the click and
// manual audition. Ends sort before starts at a shared boundary.
export function playbackGain(plan: Plan): number {
  const events: [number, number][] = [];
  for (const n of plan.notes) {
    const from = Math.max(plan.range.start, n.start);
    const to = Math.min(plan.range.end, n.start + n.duration);
    if (to > from) events.push([from, 1], [to, -1]);
  }
  events.sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  let count = 0, peak = 1;
  for (const [,delta] of events) { count += delta; peak = Math.max(peak,count); }
  return Math.min(0.42, 0.50 / peak);
}

export function scrubGain(count: number): number {
  return Math.min(0.22, 0.50 / Math.max(1,count));
}
