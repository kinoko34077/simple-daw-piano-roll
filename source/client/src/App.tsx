import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { Project } from "./project";
import { readStoredRaw, downloadProjectBackup } from "./api";
import { useProjectState } from "./project-state";
import { CELL_MIN, CELL_MAX, ROW_MIN, ROW_MAX, loadView, persistView } from "./view";
import { encodeMidi } from "./midi";
import { TOTAL_BARS, BEATS_PER_BAR, STEPS_PER_BEAT, STEPS_PER_BAR, TOTAL_STEPS, BPM_MIN, BPM_MAX, visibleDuration, validGeometry } from "./timeline";
import { makePlan, positionAt, eventsIn, envelopeTimes, type Plan } from "./playback";
import { createVoice, releaseVoice, playbackGain, scrubGain, type Voice } from "./audio";
import { TOP_MIDI, BOTTOM_MIDI, SNAP_ITEMS, FREE_NUDGE, createGeometry, resizeDuration, dragDelta, translateSelected, quantizeSelected, fitCopies, type Note } from "./edit";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconChevronsDown,
  IconChevronsUp,
  IconCopy,
  IconCopyPlus,
  IconEraser,
  IconFollow,
  IconHand,
  IconInfo,
  IconMagnet,
  IconMemo,
  IconMenuDots,
  IconMetronome,
  IconMinus,
  IconMousePointer,
  IconPalette,
  IconPaste,
  IconPause,
  IconPen,
  IconPencil,
  IconPlay,
  IconPlus,
  IconRedo,
  IconRepeat,
  IconScissors,
  IconStop,
  IconTrash,
  IconType,
  IconUndo,
  IconX,
} from "./icons";

// ---------- types ----------
type Pt = { x: number; y: number };
type Stroke = { id: string; color: string; width: number; points: Pt[] };
type TextMemo = { id: string; x: number; y: number; text: string; color: string; size: number };
type Tool = "select" | "note" | "hand" | "pen" | "text" | "erase";
type SelRect = { x0: number; y0: number; x1: number; y1: number };

// ---------- constants ----------
const ROWS = TOP_MIDI - BOTTOM_MIDI + 1;
const KEY_W = 44;
const RULER_H = 22;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MEMO_COLORS = ["#FF7EB6", "#FFD166", "#5EEAD4", "#FFFFFF", "#B6F09C"];
// Cents presets: ONE shared definition for the preset grid AND the
// note colours, so a button and a note showing the same cents can
// never drift apart. Light pastel backgrounds that step gradually
// with the value: negatives cool (blue), positives warm
// (yellow→orange), 0 is the app's standard note colour (#b6f09c),
// which the 0¢ cell therefore matches exactly. All are light enough
// that the dark value/note text stays readable on top.
// The grid holds 10 cells: the nine core presets
// (-50/-33/-25/-10/0/+10/+25/+33/+50) plus +100 filling the top end.
const CENT_DEFS = [
  { v: -50, bg: "#a9c9ee" },
  { v: -33, bg: "#b4d4f1" },
  { v: -25, bg: "#bfdef4" },
  { v: -10, bg: "#cfe9f6" },
  { v: 0, bg: "#b6f09c" },
  { v: 10, bg: "#f2e7a4" },
  { v: 25, bg: "#f7da8d" },
  { v: 33, bg: "#f9cf78" },
  { v: 50, bg: "#fbc065" },
  { v: 100, bg: "#f9ab5e" },
] as const;
// 2×5 layout: left column = positives descending, right column =
// 0 and negatives descending, paired row by row.
const CENT_GRID_ROWS: { v: number; bg: string }[][] = (() => {
  const pos = CENT_DEFS.filter((d) => d.v > 0).sort((a, b) => b.v - a.v);
  const neg = CENT_DEFS.filter((d) => d.v <= 0).sort((a, b) => b.v - a.v);
  return pos.map((d, i) => {
    const n = neg[i];
    return n ? [d, n] : [d];
  });
})();
// Colour for ANY cents value: preset values use their own colour;
// off-preset values (typed inline) take the nearest preset's colour,
// so a note never falls back to "no colour" and loses the cue.
const centColor = (cents: number): string => {
  let best: { v: number; bg: string } = CENT_DEFS[0];
  for (const d of CENT_DEFS) {
    if (Math.abs(cents - d.v) < Math.abs(cents - best.v)) best = d;
  }
  return best.bg;
};
const LONG_PRESS_MS = 450;
const MOVE_THRESHOLD = 10; // px before a press counts as a drag (cancels long-press)
const EDGE_PX = 56; // edge auto-scroll zone (px from the viewport edge) during drags
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const noteName = (midi: number) => `${NOTE_NAMES[midi % 12] ?? "?"}${Math.floor(midi / 12) - 1}`;
const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);
const freqOf = (midi: number, cents: number) =>
  440 * Math.pow(2, (midi - 69) / 12 + cents / 1200);
const fmtBeats = (steps: number) => {
  const b = steps / STEPS_PER_BEAT;
  return Number.isInteger(b) ? String(b) : b.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
};

type Drag =
  | {
      kind: "move";
      id: string;
      offStep: number;
      offPitch: number;
      x0: number;
      y0: number;
      lastDS: number;
      lastDM: number;
      group: Note[];
    }
  | { kind: "resize"; id: string }
  | { kind: "pen" }
  | { kind: "textmove"; id: string; offX: number; offY: number }
  | { kind: "erase" }
  | { kind: "pending"; x: number; y: number; midi: number; stepFloat: number }
  | { kind: "select"; x0: number; y0: number }
  | { kind: "handpan"; x: number; y: number; sl: number; st: number };

export function App() {
  const { project, projectRef, setProject, beginEdit, finishEdit, undoProject, redoProject, histState, loadError, reload, saveState, saveError, atomicSave, recoveries, canRestore, restorePending, retrySave, backup } = useProjectState();
  const overflowCount = useMemo(() => project.notes.filter(n => !validGeometry(n)).length, [project.notes]);
  const [initialView] = useState(loadView);
  const [viewSaveFailed, setViewSaveFailed] = useState(false);

  const [tool, setTool] = useState<Tool>("note");
  const [memoColor, setMemoColor] = useState<string>(MEMO_COLORS[0] ?? "#FF7EB6");
  const [snapIdx, setSnapIdx] = useState(initialView.snapIdx ?? 1); // SNAP_ITEMS index; default "Step"
  const snapOn = snapIdx > 0; // "(none)" selected = magnet off
  const [cellW, setCellW] = useState(initialView.cellW ?? 18);
  const [rowH, setRowH] = useState(initialView.rowH ?? 20);
  const [followPlay, setFollowPlay] = useState(initialView.followPlay ?? false);
  const [showLabels, setShowLabels] = useState(initialView.showLabels ?? true);
  const [loopRange, setLoopRange] = useState<{ start: number; end: number } | null>(initialView.loopRange ?? null);
  const [scrubAudition, setScrubAudition] = useState(initialView.scrubAudition ?? true);
  const [scrubIds, setScrubIds] = useState<string[]>([]);
  const [bpmOpen, setBpmOpen] = useState(false);
  const [bpmDraft, setBpmDraft] = useState<string | null>(null);
  const bpmCancelRef = useRef(false);
  const centCancelRef = useRef(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [currentStroke, setCurrentStroke] = useState<Stroke | null>(null);
  const [confirmClear, setConfirmClear] = useState<null | "notes" | "memos">(null);
  const [selRect, setSelRect] = useState<SelRect | null>(null);
  const [noteMenuId, setNoteMenuId] = useState<string | null>(null);
  const [hasClipboard, setHasClipboard] = useState(false);
  const [showMemos, setShowMemos] = useState(initialView.showMemos ?? true);
  const [dragTip, setDragTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const rollReady = !loadError;
  // Exposure control: help and secondary controls are hidden until asked
  // for; the cents editor is a thin bottom bar shown only while a note is
  // selected (and dismissible per note without losing the selection).
  const [helpOpen, setHelpOpen] = useState(false);
  const helpCloseRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!helpOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    helpCloseRef.current?.focus();
    return () => previous?.focus();
  }, [helpOpen]);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (!menuOpen) setConfirmClear(null); }, [menuOpen]);
  const [sheetDismissedFor, setSheetDismissedFor] = useState<string | null>(null);
  // Cents bar interactions. The cents value shown next to the pitch IS
  // the editor: tapping it swaps it in place for a numeric input
  // (centEditingId = the note being edited, centDraft = its text). The
  // preset strip is gone: one button (row 2) opens the 2×5 preset
  // grid as an overlay while pressed; dragging without lifting moves
  // the highlight (centHiRef), releasing commits it once. When opened
  // by a plain click (keyboard / mouse without drag) the grid stays
  // open and its cells are clickable (centPopClick).
  const [centEditingId, setCentEditingId] = useState<string | null>(null);
  const [centDraft, setCentDraft] = useState("");
  const [centPopOpen, setCentPopOpen] = useState(false);
  const [centPopClick, setCentPopClick] = useState(false);
  const [centHi, setCentHi] = useState<number | null>(null);
  const centHiRef = useRef<number | null>(null);
  const centBtnRef = useRef<HTMLButtonElement | null>(null);
  const centSuppressClickRef = useRef(0);
  const centPopRef = useRef<HTMLDivElement | null>(null);
  const centGestureRef = useRef<number | null>(null);
  // Magnet (quantize) press-and-drag list: same interaction pattern as
  // the cents preset list, anchored at the magnet button. The list is
  // position:fixed (anchor captured when it opens) so the toolbar's
  // horizontal scroll container cannot clip it.
  const [magnetPopOpen, setMagnetPopOpen] = useState(false);
  const [magnetPopClick, setMagnetPopClick] = useState(false);
  const [magnetHi, setMagnetHi] = useState<number | null>(null);
  const [magnetAnchor, setMagnetAnchor] = useState<{ left: number; top: number } | null>(null);
  const magnetHiRef = useRef<number | null>(null);
  const magnetBtnRef = useRef<HTMLButtonElement | null>(null);
  const magnetPopRef = useRef<HTMLDivElement | null>(null);
  const magnetGestureRef = useRef<number | null>(null);
  const magnetSuppressClickRef = useRef(0);
  useEffect(() => { if (centPopClick) centPopRef.current?.querySelector<HTMLElement>('[aria-selected="true"],[role="option"]')?.focus(); }, [centPopClick]);
  useEffect(() => { if (magnetPopClick) magnetPopRef.current?.querySelector<HTMLElement>('[aria-selected="true"],[role="option"]')?.focus(); }, [magnetPopClick]);
  const listKeys = (e: React.KeyboardEvent<HTMLElement>, columns: number) => {
    const keys: Record<string,number> = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns};
    const delta = keys[e.key]; if (delta === undefined) return;
    const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
    const i = options.indexOf(document.activeElement as HTMLElement);
    if (i >= 0 && options.length) { e.preventDefault(); options[(i+delta+options.length)%options.length]?.focus(); }
  };
  // Metronome on/off (persisted with the view state).
  const [metroOn, setMetroOn] = useState(initialView.metro ?? false);
  // Pen colour palette panel (floating over the roll's top-right):
  // minimised to just the palette button, or expanded to the swatches.
  const [paletteMin, setPaletteMin] = useState(initialView.paletteMin ?? false);
  // Long-press tooltip (shared by icon-only controls): holding a
  // button still for ~0.5s shows its name + one-liner near it;
  // releasing hides it and suppresses that press's click.
  const [tip, setTip] = useState<{ text: string; left: number; top: number; above: boolean } | null>(null);
  const tipTimerRef = useRef<number | null>(null);
  const tipStartRef = useRef<{ x: number; y: number } | null>(null);
  const tipSuppressRef = useRef<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(initialView.loop ?? true);
  const [volume, setVolume] = useState(initialView.volume ?? 0.7);
  const [playStep, setPlayStep] = useState(0);
  const playStepRef = useRef(0);

  const gridRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panRef = useRef<{ mx: number; my: number; sl: number; st: number } | null>(null);
  // Pinch gesture: mode is decided once from the dominant component
  // (distance change = zoom, midpoint move = pan) and locked for the
  // whole gesture so it never flaps mid-pinch. Zoom is anchored: the
  // step/pitch under the midpoint stays under the midpoint.
  const pinchRef = useRef<{
    mode: "undecided" | "pan" | "zoom";
    // Zoom mode lock: decided ONCE, from the ratio of the accumulated
    // horizontal spread change |Δdx| to the vertical |Δdy| once enough
    // movement has built up, and never changed again for the rest of
    // the gesture. One component ≥ ~2× the other → single-axis mode
    // ("x" / "y", the other axis's zoom held at exactly 0); components
    // within ~0.5–2× of each other → diagonal pinch = "both" mode,
    // where each axis zooms by its OWN spread ratio.
    axis: "x" | "y" | "both" | null;
    mx0: number; my0: number; dist0: number; dx0: number; dy0: number;
    cellW0: number; rowH0: number;
    anchorStep: number; anchorPitch: number;
    lastMx: number; lastMy: number;
  } | null>(null);
  const rulerRef = useRef<{ scrubbing: boolean } | null>(null);
  // Loop-range edge handles on the ruler: the ONLY way an edge moves is
  // by dragging its handle (or the menu steppers). The ruler drag itself
  // is seek/scrub only — it can never morph into a loop edit.
  const loopHandleRef = useRef<{ edge: "start" | "end"; id: number; offset: number; before: { start: number; end: number } } | null>(null);
  // Where the current single-finger press started; any long-press timer
  // is cancelled the moment the pointer moves past MOVE_THRESHOLD from
  // here, shared by every long-press judgement (notes, empty cells).
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  // Pre-drag snapshot so a second finger landing mid-drag can cancel the
  // drag by reverting it (no half-moved notes left behind).
  const dragSnapshotRef = useRef<{ selectedIds: string[]; primaryId: string | null; selectedTextId: string | null } | null>(null);
  // Pointers that took part in a pan (or extra fingers): their original
  // drag was cancelled, so they stay inert until they lift.
  const pinchPairRef = useRef<[number, number] | null>(null);
  const suppressRollRef = useRef(false);
  const longPressRef = useRef<number | null>(null);
  const pressTokenRef = useRef(0);
  type Tap = { tool: "note" | "select"; x: number; y: number; noteId: string | null };
  const tapCandidateRef = useRef<Tap | null>(null);
  const completedTapRef = useRef<(Tap & { time: number }) | null>(null);
  const clipboardRef = useRef<Omit<Note, "id">[] | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const autoScrollRef = useRef<number | null>(null);
  // Piano-key column gesture state. One finger: tap/hold = audition the
  // key; a drag past ~8px becomes a SILENT vertical scroll — the preview
  // is cut the moment the drag is recognised and never restarts while
  // that drag lasts (crossing keys must not blip). Two fingers: the same
  // pinch/pan state machine as the grid (pinchRef / panRef), so a pinch
  // on the keys zooms row height with the pitch under the midpoint
  // anchored, sharing the one rowH state with the grid.
  const keyDragRef = useRef<{ x: number; y: number; st: number; scrolling: boolean } | null>(null);
  const scrollSaveTimerRef = useRef<number | null>(null);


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
    setScrubIds((prev) => {
      const key = (a: string[]) => [...a].sort().join(",");
      return key(prev) === key([...activeIds]) ? prev : [...activeIds];
    });
  };

  // Turning scrub audition off (or unmounting) silences it immediately.
  useEffect(() => {
    if (!scrubAudition) stopScrubAudition();
  }, [scrubAudition]);
  useEffect(
    () => () => {
      for (const id of [...scrubVoicesRef.current.keys()]) stopScrubVoice(id);
    },
    [],
  );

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
    rulerRef.current = null;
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
  // A memo-only edit does not interrupt playback.
  useEffect(() => {
    const p = playRef.current;
    const ctx = actxRef.current;
    if (!p || !ctx || rulerRef.current?.scrubbing) return;
    const pos = positionAt(p.plan, p.plan.start + Math.max(0, ctx.currentTime - p.startCtx) / p.plan.secondsPerStep);
    startPlay(pos);
  }, [project.notes, project.bpm, loop, loopRange, metroOn]);

  const togglePlay = () => {
    if (playing) stopPlay(false);
    else startPlay(playStepRef.current);
  };

  const seekTo = (s: number) => {
    const v = clamp(s, 0, TOTAL_STEPS);
    playStepRef.current = v;
    setPlayStep(v);
  };
  const finishScrub = () => {
    if (!rulerRef.current?.scrubbing) return;
    rulerRef.current = null;
    stopScrubAudition();
    if (playing) startPlay(playStepRef.current);
  };

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== "hidden") return;
      if (rulerRef.current?.scrubbing) stopPlay(false);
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
  useEffect(() => () => stopAutoScroll(), []);

  // ---------- view preferences ----------
  useEffect(() => {
    setViewSaveFailed(!persistView({ cellW, rowH, metro: metroOn, paletteMin, snapIdx, followPlay,
      showLabels, scrubAudition, showMemos, loop, loopRange, volume }));
  }, [cellW, rowH, metroOn, paletteMin, snapIdx, followPlay, showLabels, scrubAudition, showMemos, loop, loopRange, volume]);
  useEffect(() => {
    const flushScroll = () => { const sc = scrollRef.current; if (sc) persistView({ sl: sc.scrollLeft, st: sc.scrollTop }); };
    window.addEventListener("pagehide", flushScroll);
    return () => {
      window.removeEventListener("pagehide", flushScroll);
      if (scrollSaveTimerRef.current !== null) window.clearTimeout(scrollSaveTimerRef.current);
    };
  }, []);

  // Restore the saved scroll position once the roll is mounted. With
  // no saved position, open on the usual working area (around middle
  // C, C4) — never at the very bottom of the now C-1…B8 range.
  useEffect(() => {
    if (!rollReady) return;
    const v = initialView;
    const sc = scrollRef.current;
    if (!sc) return;
    sc.scrollLeft = v?.sl ?? 0;
    sc.scrollTop =
      v?.st ?? Math.max(0, (TOP_MIDI - 60) * rowH + RULER_H - sc.clientHeight / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollReady]);

  // Ctrl+wheel zooms the time axis (selection and playhead are state, so
  // they are preserved across zoom changes).
  useEffect(() => {
    if (!rollReady) return;
    const sc = scrollRef.current;
    if (!sc) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setCellW((v) => clamp(v + (e.deltaY < 0 ? 2 : -2), CELL_MIN, CELL_MAX));
    };
    sc.addEventListener("wheel", onWheel, { passive: false });
    return () => sc.removeEventListener("wheel", onWheel);
  }, [rollReady]);

  // A pinch over the roll/keys must never leak into the browser's own
  // page zoom (the other reading of "the whole view zoomed"). The
  // grid, keys and ruler already carry touch-action:none; this is the
  // belt-and-braces net on the scroll container itself: multi-touch
  // moves are preventDefaulted and iOS gesture events are cancelled.
  useEffect(() => {
    if (!rollReady) return;
    const sc = scrollRef.current;
    if (!sc) return;
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    const onGesture: EventListener = (e) => e.preventDefault();
    sc.addEventListener("touchmove", onTouchMove, { passive: false });
    sc.addEventListener("gesturestart", onGesture);
    return () => {
      sc.removeEventListener("touchmove", onTouchMove);
      sc.removeEventListener("gesturestart", onGesture);
    };
  }, [rollReady]);

  // Pinch-zoom anchor: after a zoom step changes cellW/rowH, shift the
  // scroll so the step/pitch that was under the pinch midpoint is back
  // under the (current) midpoint — the centre never jumps.
  useEffect(() => {
    const p = pinchRef.current;
    const sc = scrollRef.current;
    if (!p || p.mode !== "zoom" || !sc) return;
    const r = sc.getBoundingClientRect();
    // Re-anchor exactly the axes the locked mode zooms: a single-axis
    // mode leaves the other axis's scroll untouched (its zoom is
    // frozen); "both" (diagonal) re-anchors both.
    if (p.axis === "x" || p.axis === "both") {
      sc.scrollLeft = p.anchorStep * cellW + KEY_W - (p.lastMx - r.left);
    }
    if (p.axis === "y" || p.axis === "both") {
      sc.scrollTop = (TOP_MIDI + 1 - p.anchorPitch) * rowH + RULER_H - (p.lastMy - r.top);
    }
  }, [cellW, rowH]);

  // Follow-playhead: keep the playing position inside the viewport.
  useEffect(() => {
    if (!playing || !followPlay) return;
    const sc = scrollRef.current;
    if (!sc) return;
    const x = playStep * cellW;
    const viewL = sc.scrollLeft;
    const viewR = viewL + sc.clientWidth - KEY_W;
    if (x < viewL || x > viewR - 24) {
      sc.scrollLeft = Math.max(0, x - 48);
    }
  }, [playStep, playing, followPlay, cellW]);

  // ---------- helpers ----------
  const onScrollSave = () => {
    if (scrollSaveTimerRef.current) return;
    scrollSaveTimerRef.current = window.setTimeout(() => {
      scrollSaveTimerRef.current = null;
      const sc = scrollRef.current;
      if (sc) setViewSaveFailed(!persistView({ sl: sc.scrollLeft, st: sc.scrollTop }));
    }, 150);
  };
  const selectedNote = project.notes.find((n) => n.id === primaryId) ?? null;
  const selectedText = project.texts.find((t) => t.id === selectedTextId) ?? null;
  const updateText = (id: string, patch: Partial<TextMemo>) =>
    setProject((p) => ({ ...p, texts: p.texts.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  const deleteText = (id: string) => {
    setProject((p) => ({ ...p, texts: p.texts.filter((t) => t.id !== id) }));
    if (selectedTextId === id) setSelectedTextId(null);
    if (editingTextId === id) setEditingTextId(null);
  };
  const gridW = TOTAL_STEPS * cellW;
  const gridH = ROWS * rowH;
  const divStep = SNAP_ITEMS[snapIdx]?.step ?? 1;
  const snapStep = snapOn ? divStep : 0;

  const updateNote = (id: string, patch: Partial<Note>) =>
    setProject((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const deleteNote = (id: string) => {
    setProject((p) => ({ ...p, notes: p.notes.filter((n) => n.id !== id) }));
    setSelectedIds((ids) => ids.filter((x) => x !== id));
    if (primaryId === id) setPrimaryId(null);
    if (noteMenuId === id) setNoteMenuId(null);
  };
  // Cents edits from the inspector apply to every selected note.
  const applyCents = (cents: number) => {
    const ids = selectedIds.length > 0 ? selectedIds : primaryId ? [primaryId] : [];
    if (ids.length === 0) return;
    setProject((p) => ({
      ...p,
      notes: p.notes.map((n) => (ids.includes(n.id) ? { ...n, cents } : n)),
    }));
  };

  // ---------- cents bar: inline edit + press-and-drag preset list ----------
  const updateCentHi = (v: number | null) => {
    centHiRef.current = v;
    setCentHi(v);
  };
  // Which preset (if any) is under the point? The list opens upward
  // from the row-2 button; points outside it (the button itself, or
  // anywhere else) mean "no selection" = releasing there cancels.
  const centAtPoint = (x: number, y: number): number | null => {
    const pop = centPopRef.current;
    if (!pop) return null;
    const items = Array.from(pop.querySelectorAll<HTMLElement>("[data-cent]"));
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const v = Number(el.dataset.cent);
        return Number.isFinite(v) ? v : null;
      }
    }
    return null;
  };
  const centPressStart = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const n = selectedNote;
    if (!n) return;
    if (centGestureRef.current !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    centGestureRef.current = e.pointerId;
    setCentPopClick(false);
    setCentPopOpen(true);
    updateCentHi(centAtPoint(e.clientX, e.clientY));
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
    startPreview(n.midi, n.cents);
  };
  const centPressMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (centGestureRef.current !== e.pointerId) return;
    const n = selectedNote;
    const v = centAtPoint(e.clientX, e.clientY);
    if (v !== centHiRef.current) {
      updateCentHi(v);
      // audition follows the highlighted preset while dragging
      if (n && v !== null) updatePreview(n.midi, v);
    }
  };
  const centPressEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (centGestureRef.current !== e.pointerId) return;
    centGestureRef.current = null;
    // The click event that follows this pointerup belongs to the
    // gesture; the button's onClick must ignore it (it only serves
    // keyboard / no-pointer activation).
    centSuppressClickRef.current = Date.now();
    const v = e.type === "pointerup" ? centAtPoint(e.clientX, e.clientY) : null;
    updateCentHi(null);
    setCentPopOpen(false);
    stopPreview();
    // One commit on release = one history entry. No highlight (plain
    // tap, or released outside the list) keeps the current value.
    if (v !== null) applyCents(v);
  };
  const commitCentDraft = () => {
    const v = Math.round(Number(centDraft));
    if (!centCancelRef.current && centDraft.trim() && Number.isFinite(v)) applyCents(clamp(v, -100, 100));
    centCancelRef.current = false;
    setCentEditingId(null);
  };
  const deleteSelected = () => {
    if (selectedIds.length === 0) return;
    const ids = selectedIds;
    setProject((p) => ({ ...p, notes: p.notes.filter((n) => !ids.includes(n.id)) }));
    setSelectedIds([]);
    setPrimaryId(null);
    setNoteMenuId(null);
  };

  // ---------- undo / redo ----------
  const pruneSelectionTo = (p: Project) => {
    setSelectedIds((ids) => ids.filter((id) => p.notes.some((n) => n.id === id)));
    setPrimaryId((cur) => (cur && p.notes.some((n) => n.id === cur) ? cur : null));
    setSelectedTextId((cur) => (cur && p.texts.some((t) => t.id === cur) ? cur : null));
    setNoteMenuId(null);
  };
  const undo = () => { const p=undoProject(); if (p) pruneSelectionTo(p); };
  const redo = () => { const p=redoProject(); if (p) pruneSelectionTo(p); };

  // ---------- copy / paste ----------
  const copyNotes = (ids: string[]) => {
    const items = project.notes
      .filter((n) => ids.includes(n.id))
      .map((n) => ({ midi: n.midi, start: n.start, duration: n.duration, cents: n.cents }));
    if (items.length === 0) return;
    clipboardRef.current = items;
    setHasClipboard(true);
  };
  const placeCopies = (items: Omit<Note, "id">[], anchor: number, step = 0) => {
    const copies = fitCopies(items, anchor, step);
    if (!copies) return;
    const fresh: Note[] = copies.map(n => ({ ...n, id: uid() }));
    setProject(p => ({ ...p, notes: [...p.notes, ...fresh] }));
    setSelectedIds(fresh.map(n => n.id));
    setPrimaryId(fresh[0]?.id ?? null);
    setSelectedTextId(null);
  };
  const pasteNotes = () => {
    const clip = clipboardRef.current;
    if (clip) placeCopies(clip, playStepRef.current, snapStep);
  };
  const duplicateSelected = () => {
    const items = project.notes.filter(n => selectedIds.includes(n.id));
    if (items.length) placeCopies(items, Math.max(...items.map(n => n.start + n.duration)));
  };

  // ---------- selection transforms / view helpers ----------
  const transposeSelected = (delta: number) => {
    setProject(p => {
      const notes = translateSelected(p.notes, selectedIds, 0, delta);
      return notes === p.notes ? p : { ...p, notes };
    });
  };
  const nudgeSelected = (dir: 1 | -1) => {
    setProject(p => {
      const notes = translateSelected(p.notes, selectedIds, dir * (snapStep || FREE_NUDGE), 0);
      return notes === p.notes ? p : { ...p, notes };
    });
  };
  // ---------- magnet = quantize: press-and-drag list (FL labels) ----------
  // The magnet IS the quantize control — the same press-and-drag
  // pattern as the cents preset list. Pressing magnet opens the snap list;
  // keep holding and drag to highlight an item, release to commit,
  // release outside to cancel. "(none)" = magnet off; any other item =
  // magnet on at that interval, and committing re-snaps the selected
  // notes' starts to it (the quantize action). A plain tap that
  // selects nothing keeps the current item — there is no separate
  // on/off toggle to contradict the list.
  const applySnapItem = (idx: number) => {
    setSnapIdx(idx);
    const step = SNAP_ITEMS[idx]?.step ?? 0;
    if (step > 0 && selectedIds.length) setProject(p => ({ ...p, notes: quantizeSelected(p.notes, selectedIds, step) }));
  };
  const updateMagnetHi = (v: number | null) => {
    magnetHiRef.current = v;
    setMagnetHi(v);
  };
  const magnetAtPoint = (x: number, y: number): number | null => {
    const pop = magnetPopRef.current;
    if (!pop) return null;
    const items = Array.from(pop.querySelectorAll<HTMLElement>("[data-snap]"));
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const v = Number(el.dataset.snap);
        return Number.isFinite(v) ? v : null;
      }
    }
    return null;
  };
  const openMagnetList = () => {
    const r = magnetBtnRef.current?.getBoundingClientRect();
    if (r) {
      setMagnetAnchor({
        left: clamp(r.left, 4, Math.max(4, window.innerWidth - 184)),
        top: r.bottom + 4,
      });
    }
    setMagnetPopOpen(true);
  };
  const magnetPressStart = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (magnetGestureRef.current !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    magnetGestureRef.current = e.pointerId;
    setMagnetPopClick(false);
    openMagnetList();
    updateMagnetHi(magnetAtPoint(e.clientX, e.clientY));
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
  };
  const magnetPressMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (magnetGestureRef.current !== e.pointerId) return;
    const v = magnetAtPoint(e.clientX, e.clientY);
    if (v !== magnetHiRef.current) updateMagnetHi(v);
  };
  const magnetPressEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (magnetGestureRef.current !== e.pointerId) return;
    magnetGestureRef.current = null;
    magnetSuppressClickRef.current = Date.now();
    const v = e.type === "pointerup" ? magnetAtPoint(e.clientX, e.clientY) : null;
    updateMagnetHi(null);
    setMagnetPopOpen(false);
    // No highlight (plain tap, or released outside the list) keeps the
    // current interval untouched.
    if (v !== null) applySnapItem(v);
  };
  const magnetClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    // Click-mode (keyboard / no-drag mouse): toggle the clickable list.
    if (e.detail !== 0 && Date.now() - magnetSuppressClickRef.current < 600) {
      magnetSuppressClickRef.current = 0;
      return;
    }
    if (magnetPopClick) {
      setMagnetPopOpen(false);
      setMagnetPopClick(false);
    } else {
      openMagnetList();
      setMagnetPopClick(true);
      updateMagnetHi(null);
    }
  };

  const pendingViewScrollRef = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const target = pendingViewScrollRef.current, sc = scrollRef.current;
    if (!target || !sc) return;
    pendingViewScrollRef.current = null;
    sc.scrollLeft = target.left;
    sc.scrollTop = target.top;
  }, [cellW, rowH]);
  const applyView = (w: number, h: number, left: number, top: number) => {
    const target = { left: Math.max(0, left), top: Math.max(0, top) };
    if (w === cellW && h === rowH) {
      const sc = scrollRef.current;
      if (sc) { sc.scrollLeft = target.left; sc.scrollTop = target.top; }
      return;
    }
    pendingViewScrollRef.current = target;
    setCellW(w);
    setRowH(h);
  };
  const scrollToStep = (step: number, midiCenter?: number) => {
    const sc = scrollRef.current;
    if (!sc) return;
    sc.scrollLeft = Math.max(0, step * cellW - 24);
    if (midiCenter !== undefined) {
      sc.scrollTop = Math.max(0, (TOP_MIDI - midiCenter) * rowH - sc.clientHeight / 2 + RULER_H);
    }
  };
  const zoomToFit = () => {
    const sc = scrollRef.current;
    if (!sc) return;
    const viewW = Math.max(1, sc.clientWidth - KEY_W - 8);
    const viewH = Math.max(1, sc.clientHeight - RULER_H - 8);
    const ns = project.notes;
    const s0 = ns.length ? Math.min(...ns.map((n) => n.start)) : 0;
    const s1 = ns.length ? Math.max(...ns.map((n) => n.start + visibleDuration(n))) : TOTAL_STEPS;
    const mLo = ns.length ? Math.min(...ns.map((n) => n.midi)) : BOTTOM_MIDI;
    const mHi = ns.length ? Math.max(...ns.map((n) => n.midi)) : TOP_MIDI;
    const nw = clamp(viewW / Math.max(1, s1 - s0), CELL_MIN, CELL_MAX);
    const nh = clamp(viewH / Math.max(1, mHi - mLo + 1), ROW_MIN, ROW_MAX);
    applyView(nw, nh, s0 * nw - 4, (TOP_MIDI - mHi) * nh - 4);
  };
  const resetView = () => {
    const height = scrollRef.current?.clientHeight ?? 0;
    applyView(18, 20, 0, (TOP_MIDI - 60) * 20 - height / 2 + RULER_H);
  };

  // Loop ranges are created from an explicit control (the … menu), never
  // from a hidden gesture: one bar starting at the playhead's bar. The
  // edges are then adjusted with the ruler handles or menu steppers.
  const createLoopAtPlayhead = () => {
    const start = clamp(Math.floor(playStepRef.current / STEPS_PER_BAR) * STEPS_PER_BAR, 0, TOTAL_STEPS - STEPS_PER_BAR);
    setLoopRange({ start, end: start + STEPS_PER_BAR });
    setLoop(true);
  };

  // ---------- MIDI export ----------
  const exportMidi = () => {
    let bytes: Uint8Array;
    try {
      bytes = encodeMidi(project);
    } catch (error) {
      // Export failure does not change the editable project or its saved data.
      window.alert(error instanceof Error ? error.message : "MIDI書き出しに失敗しました。");
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "audio/midi" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "pianoroll.mid";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const notesInRect = (r: SelRect): Note[] => {
    const s0 = Math.min(r.x0, r.x1) / cellW;
    const s1 = Math.max(r.x0, r.x1) / cellW;
    const pHi = TOP_MIDI + 1 - Math.min(r.y0, r.y1) / rowH;
    const pLo = TOP_MIDI + 1 - Math.max(r.y0, r.y1) / rowH;
    return project.notes.filter(
      (n) => n.start < s1 && n.start + n.duration > s0 && n.midi < pHi && n.midi + 1 > pLo,
    );
  };
  const liveSelIds = selRect ? notesInRect(selRect).map((n) => n.id) : null;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const liveSet = new Set(liveSelIds ?? []);
  const scrubSet = useMemo(() => new Set(scrubIds), [scrubIds]);
  const strokePoints = useMemo(() => new Map(project.strokes.map(stroke => [stroke.id, stroke.points.map(pt => `${Math.max(0, pt.x * STEPS_PER_BEAT * cellW)},${(TOP_MIDI + 1 - pt.y) * rowH}`).join(" ")])), [project.strokes, cellW, rowH]);

  const posFromClient = (clientX: number, clientY: number) => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return {
      x, y,
      stepFloat: x / cellW,
      pitchFloat: TOP_MIDI + 1 - y / rowH, // midi + fraction, row m spans [m, m+1)
      midi: clamp(TOP_MIDI - Math.floor(y / rowH), BOTTOM_MIDI, TOP_MIDI),
      beats: x / cellW / STEPS_PER_BEAT,
    };
  };

  const eraseAt = (x: number, y: number, stepFloat: number, midi: number) => {
    setProject((p) => {
      const noteHit = [...p.notes].reverse().find(
        (n) => midi === n.midi && stepFloat >= n.start && stepFloat < n.start + n.duration,
      );
      if (noteHit) return { ...p, notes: p.notes.filter((n) => n.id !== noteHit.id) };
      const textHit = [...p.texts].reverse().find((t) => {
        const tx = t.x * STEPS_PER_BEAT * cellW;
        const ty = (TOP_MIDI + 1 - t.y) * rowH;
        return Math.abs(x - tx) < 90 && Math.abs(y - ty) < 16;
      });
      if (textHit) return { ...p, texts: p.texts.filter((t) => t.id !== textHit.id) };
      const strokeHit = p.strokes.find((s) =>
        s.points.some((pt) => {
          const px = pt.x * STEPS_PER_BEAT * cellW;
          const py = (TOP_MIDI + 1 - pt.y) * rowH;
          return Math.hypot(px - x, py - y) < 12;
        }),
      );
      if (strokeHit) return { ...p, strokes: p.strokes.filter((s) => s.id !== strokeHit.id) };
      return p;
    });
  };

  const createNoteAt = (midi: number, stepFloat: number, dragEnd?: number): Note => {
    const geometry = createGeometry(midi, stepFloat, snapStep);
    const duration = dragEnd === undefined ? geometry.duration : resizeDuration(geometry.start, dragEnd, snapStep) ?? geometry.duration;
    const n: Note = { id: uid(), ...geometry, duration, cents: 0 };
    setProject((p) => ({ ...p, notes: [...p.notes, n] }));
    setSelectedIds([n.id]);
    setPrimaryId(n.id);
    setSelectedTextId(null);
    return n;
  };

  // ---------- long-press → range selection ----------
  const clearLongPress = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };
  const beginSelect = (x0: number, y0: number) => {
    stopPreview();
    tapCandidateRef.current = null;
    completedTapRef.current = null;
    dragRef.current = { kind: "select", x0, y0 };
    setSelRect({ x0, y0, x1: x0, y1: y0 });
  };
  const armLongPress = (x: number, y: number) => {
    clearLongPress();
    const token = pressTokenRef.current;
    longPressRef.current = window.setTimeout(() => {
      longPressRef.current = null;
      if (pressTokenRef.current !== token) return;
      const d = dragRef.current;
      if (d && (d.kind === "pending" || d.kind === "move")) beginSelect(x, y);
    }, LONG_PRESS_MS);
  };

  // ---------- two-finger pan: strict gesture separation ----------
  // A single active pointer NEVER pans. The first pointer starts its tool
  // drag immediately (no pan-detection delay, no threshold gating). Only
  // the moment a second pointer lands does the gesture switch to pan, and
  // at that moment the in-progress drag is cancelled by reverting to the
  // snapshot taken when it started, so no half-moved note, half-resized
  // note, or half-erased item is left behind.
  const takeDragSnapshot = () => {
    if (!dragSnapshotRef.current) {
      beginEdit("gesture");
      dragSnapshotRef.current = { selectedIds: [...selectedIds], primaryId, selectedTextId };
    }
  };
  const cancelDragForPan = () => {
    const snap = dragSnapshotRef.current;
    if (snap) {
      finishEdit("gesture", false);
      setSelectedIds(snap.selectedIds);
      setPrimaryId(snap.primaryId);
      setSelectedTextId(snap.selectedTextId);
    }
    dragSnapshotRef.current = null;
    tapCandidateRef.current = null;
    completedTapRef.current = null;
    pressStartRef.current = null;
    dragRef.current = null;
    strokeRef.current = null;
    setCurrentStroke(null);
    setSelRect(null);
    setDragTip(null);
    clearLongPress();
    stopPreview();
    stopAutoScroll();
  };

  // ---------- shared two-finger pinch/pan (grid AND piano keys) ----------
  // One state machine for both surfaces, so the axis lock behaves
  // identically wherever the pinch starts.
  const beginPinch = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const sl = scrollRef.current?.scrollLeft ?? 0;
    const st = scrollRef.current?.scrollTop ?? 0;
    panRef.current = { mx, my, sl, st };
    // Anchor: the grid position under the midpoint right now. Zoom
    // keeps this exact step/pitch under the fingers.
    const rect = scrollRef.current?.getBoundingClientRect();
    pinchRef.current = {
      mode: "undecided",
      axis: null,
      mx0: mx,
      my0: my,
      dist0: Math.hypot(b.x - a.x, b.y - a.y),
      dx0: Math.abs(b.x - a.x),
      dy0: Math.abs(b.y - a.y),
      cellW0: cellW,
      rowH0: rowH,
      anchorStep: rect ? (sl + (mx - rect.left) - KEY_W) / cellW : 0,
      anchorPitch: rect ? TOP_MIDI + 1 - (st + (my - rect.top) - RULER_H) / rowH : 60,
      lastMx: mx,
      lastMy: my,
    };
  };
  // Zoom ratio along one axis. With a healthy starting spread the raw
  // ratio is used; with a tiny starting spread (fingers almost
  // aligned) a soft baseline keeps the ratio from exploding.
  const axisScale = (cur: number, start: number) =>
    start >= 24 ? cur / start : (cur + 40) / (start + 40);
  const applyPinchMove = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const p = pinchRef.current;
    const pan = panRef.current;
    const sc = scrollRef.current;
    if (!p || !pan || !sc) return;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    p.lastMx = mx;
    p.lastMy = my;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    if (p.mode === "undecided") {
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const distDelta = Math.abs(dist - p.dist0);
      const midMove = Math.hypot(mx - p.mx0, my - p.my0);
      if (distDelta < 7 && midMove < 7) return;
      if (distDelta >= midMove) {
        // Zoom candidate — but the mode stays UNDECIDED until enough
        // spread change has accumulated to judge the intent (dominant
        // component ≥ 12px). Then the ratio decides, once, for the
        // whole gesture:
        //   dominant ≥ 2× the other → single-axis (that axis only)
        //   components within ~0.5–2× → diagonal pinch = BOTH axes,
        //     each zooming by its own spread ratio
        // Until the judgement lands, no zoom happens on either axis,
        // so a horizontal-only or vertical-only intent can never leak
        // into a both-axes zoom from early noise.
        const chX = Math.abs(dx - p.dx0);
        const chY = Math.abs(dy - p.dy0);
        const dom = Math.max(chX, chY);
        const sub = Math.min(chX, chY);
        if (dom < 12) return;
        p.mode = "zoom";
        p.axis = dom >= sub * 2 ? (chX >= chY ? "x" : "y") : "both";
      } else {
        p.mode = "pan";
      }
    }
    if (p.mode === "zoom") {
      // Locked mode only: in a single-axis mode the other axis's
      // setter is never called, so its zoom stays exactly where the
      // gesture started. In "both" (diagonal) mode each axis zooms by
      // its OWN spread ratio — neither drags the other along.
      if (p.axis === "x" || p.axis === "both") {
        setCellW(clamp(p.cellW0 * axisScale(dx, p.dx0), CELL_MIN, CELL_MAX));
      }
      if (p.axis === "y" || p.axis === "both") {
        setRowH(clamp(p.rowH0 * axisScale(dy, p.dy0), ROW_MIN, ROW_MAX));
      }
      return; // scroll correction happens in the anchor effect
    }
    // pan: midpoint movement scrolls both directions (this is a pan,
    // not a zoom — neither scale changes)
    sc.scrollLeft = pan.sl - (mx - pan.mx);
    sc.scrollTop = pan.st - (my - pan.my);
  };

  // A browser emits one pointermove per finger, even for one physical
  // two-finger movement. Classifying the first intermediate sample alone
  // can mistake a parallel pan for a pinch. Classify the latest pair once
  // per animation frame; discard callbacks from a finished gesture.
  const gestureFrameRef = useRef<number | null>(null);
  const queuePinchMove = () => {
    if (gestureFrameRef.current !== null) return;
    const gesture = pinchRef.current;
    gestureFrameRef.current = requestAnimationFrame(() => {
      gestureFrameRef.current = null;
      const pair = pinchPairRef.current;
      if (!gesture || gesture !== pinchRef.current || !pair) return;
      const a = pointersRef.current.get(pair[0]), b = pointersRef.current.get(pair[1]);
      if (a && b) applyPinchMove(a, b);
    });
  };
  useEffect(() => () => {
    if (gestureFrameRef.current !== null) cancelAnimationFrame(gestureFrameRef.current);
  }, []);

  // One pointer lifetime for the complete roll, including keys and memo overlays.
  const registerRollPointer = (e: React.PointerEvent, capture: HTMLElement): boolean => {
    if (e.pointerType === "mouse" && e.button !== 0) return false;
    const points = pointersRef.current;
    if (points.has(e.pointerId)) return false;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { capture.setPointerCapture(e.pointerId); } catch { /* window fallback */ }
    if (suppressRollRef.current) return false;
    if (points.size === 1) return true;
    if (points.size === 2) {
      const ids = [...points.keys()];
      const a = ids[0], b = ids[1];
      if (a === undefined || b === undefined) return false;
      cancelDragForPan();
      keyDragRef.current = null;
      pinchPairRef.current = [a, b];
      beginPinch(points.get(a)!, points.get(b)!);
    }
    return false;
  };
  const trackRollPointer = (e: React.PointerEvent): boolean => {
    const point = pointersRef.current.get(e.pointerId);
    if (!point) return false;
    point.x = e.clientX;
    point.y = e.clientY;
    if (pinchPairRef.current) {
      if (pinchPairRef.current.includes(e.pointerId)) queuePinchMove();
      return false;
    }
    return !suppressRollRef.current && pointersRef.current.size === 1;
  };
  const endRollPointer = (id: number): boolean => {
    const points = pointersRef.current;
    if (!points.has(id)) return false;
    const pair = pinchPairRef.current;
    const single = !pair && !suppressRollRef.current && points.size === 1;
    points.delete(id);
    if (pair?.includes(id)) {
      pinchPairRef.current = null;
      panRef.current = null;
      pinchRef.current = null;
      suppressRollRef.current = points.size > 0;
    }
    if (!points.size) {
      suppressRollRef.current = false;
      pressStartRef.current = null;
    }
    return single;
  };

  // ---------- grid pointer handlers ----------
  const onGridDown = (e: React.PointerEvent) => {
    if (!registerRollPointer(e, e.currentTarget as HTMLElement)) return;
    if (editingTextId) setEditingTextId(null);
    setNoteMenuId(null);
    lastPointerRef.current = { x: e.clientX, y: e.clientY };

    const pos = posFromClient(e.clientX, e.clientY);
    if (!pos) return;
    pressTokenRef.current += 1;
    pressStartRef.current = { x: e.clientX, y: e.clientY };
    tapCandidateRef.current = null;
    if (tool !== "note" && tool !== "select") completedTapRef.current = null;

    if (tool === "hand") {
      // explicit one-finger pan mode (alternative to two-finger pan)
      dragRef.current = {
        kind: "handpan",
        x: e.clientX,
        y: e.clientY,
        sl: scrollRef.current?.scrollLeft ?? 0,
        st: scrollRef.current?.scrollTop ?? 0,
      };
      return;
    }
    if (tool === "select") {
      const hit = [...projectRef.current.notes].reverse().find(
        (n) => pos.midi === n.midi && pos.stepFloat >= n.start && pos.stepFloat < n.start + n.duration,
      );
      tapCandidateRef.current = { tool, x: e.clientX, y: e.clientY, noteId: hit?.id ?? null };
      // drag immediately draws the range-selection rectangle
      dragRef.current = { kind: "select", x0: pos.x, y0: pos.y };
      setSelRect({ x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y });
      return;
    }
    if (tool === "pen") {
      const s: Stroke = { id: uid(), color: memoColor, width: 2.2, points: [{ x: clamp(pos.beats, 0, TOTAL_BARS * BEATS_PER_BAR), y: clamp(pos.pitchFloat, BOTTOM_MIDI, TOP_MIDI + 1) }] };
      strokeRef.current = s;
      setCurrentStroke(s);
      dragRef.current = { kind: "pen" };
      return;
    }
    if (tool === "erase") {
      takeDragSnapshot();
      dragRef.current = { kind: "erase" };
      eraseAt(pos.x, pos.y, pos.stepFloat, pos.midi);
      return;
    }
    if (tool === "text") {
      takeDragSnapshot();
      const t: TextMemo = { id: uid(), x: clamp(pos.beats, 0, TOTAL_BARS * BEATS_PER_BAR), y: clamp(pos.pitchFloat, BOTTOM_MIDI, TOP_MIDI + 1), text: "", color: memoColor, size: 14 };
      setProject((p) => ({ ...p, texts: [...p.texts, t] }));
      setSelectedTextId(t.id);
      setSelectedIds([]);
      setPrimaryId(null);
      return;
    }
    // note tool
    const hit = [...project.notes].reverse().find(
      (n) => pos.midi === n.midi && pos.stepFloat >= n.start && pos.stepFloat < n.start + n.duration,
    );

    tapCandidateRef.current = { tool: "note", x: e.clientX, y: e.clientY, noteId: hit?.id ?? null };

    if (hit) {
      if (!selectedIds.includes(hit.id)) setSelectedIds([hit.id]);
      setPrimaryId(hit.id);
      setSelectedTextId(null);
      takeDragSnapshot();
      // Resize grab zone: the visual edge stays thin, but the touch
      // target is ~16px (or half the note, whichever is smaller) so the
      // right edge is grabbable with a fingertip.
      const shown = visibleDuration(hit);
      const resizeZone = Math.min(shown / 2, Math.max(16, cellW * 0.6) / cellW);
      if (pos.stepFloat > hit.start + shown - resizeZone) {
        dragRef.current = { kind: "resize", id: hit.id };
        startPreview(hit.midi, hit.cents);
      } else {
        const groupIds =
          selectedIds.includes(hit.id) && selectedIds.length > 1 ? selectedIds : [hit.id];
        const group = project.notes
          .filter((n) => groupIds.includes(n.id));
        dragRef.current = {
          kind: "move",
          id: hit.id,
          offStep: pos.stepFloat - hit.start,
          offPitch: pos.pitchFloat - hit.midi,
          x0: pos.x,
          y0: pos.y,
          lastDS: 0,
          lastDM: 0,
          group,
        };
        startPreview(hit.midi, hit.cents);
        armLongPress(pos.x, pos.y);
      }
      return;
    }
    // empty cell: wait to see whether this is a tap (create note), a drag
    // (create + resize), or a long-press (range selection)
    takeDragSnapshot();
    dragRef.current = { kind: "pending", x: pos.x, y: pos.y, midi: pos.midi, stepFloat: pos.stepFloat };
    startPreview(pos.midi, 0);
    armLongPress(pos.x, pos.y);
  };

  // Applies the active drag at a client position. Called from pointermove
  // and from the edge auto-scroll loop: after the container scrolls, the
  // same client position maps to a new grid position, so a dragged note or
  // selection follows into newly revealed rows/columns — all the way to
  // the lowest/highest pitches and the last bar.
  const applyDrag = (clientX: number, clientY: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pos = posFromClient(clientX, clientY);
    if (!pos) return;

    if (drag.kind === "handpan") {
      const sc = scrollRef.current;
      if (sc) {
        sc.scrollLeft = drag.sl - (clientX - drag.x);
        sc.scrollTop = drag.st - (clientY - drag.y);
      }
      return;
    }
    if (drag.kind === "pen" && strokeRef.current) {
      // A stroke lives in the grid only: dragging across the piano-key
      // column clamps to the grid origin instead of drawing over it.
      const bx = clamp(pos.beats, 0, TOTAL_BARS * BEATS_PER_BAR);
      const by = clamp(pos.pitchFloat, BOTTOM_MIDI, TOP_MIDI + 1);
      const last = strokeRef.current.points[strokeRef.current.points.length - 1];
      if (last && Math.hypot(bx - last.x, by - last.y) < 0.03) return;
      const s = { ...strokeRef.current, points: [...strokeRef.current.points, { x: bx, y: by }] };
      strokeRef.current = s;
      setCurrentStroke(s);
      return;
    }
    if (drag.kind === "erase") {
      eraseAt(pos.x, pos.y, pos.stepFloat, pos.midi);
      return;
    }
    if (drag.kind === "pending") {
      if (Math.hypot(pos.x - drag.x, pos.y - drag.y) > MOVE_THRESHOLD) {
        clearLongPress();
        const n = createNoteAt(drag.midi, drag.stepFloat, pos.stepFloat);
        dragRef.current = { kind: "resize", id: n.id };
      }
      return;
    }
    if (drag.kind === "select") {
      setSelRect({ x0: drag.x0, y0: drag.y0, x1: pos.x, y1: pos.y });
      return;
    }
    if (drag.kind === "move") {
      if (Math.hypot(pos.x - drag.x0, pos.y - drag.y0) > MOVE_THRESHOLD) clearLongPress();
      const anchor = drag.group.find(n => n.id === drag.id);
      if (!anchor) return;
      const delta = dragDelta(drag.group, anchor, pos.stepFloat - drag.offStep, pos.pitchFloat - drag.offPitch, snapStep);
      const dS = delta.time, dM = delta.pitch;
      const targetStart = anchor.start + dS, targetMidi = anchor.midi + dM;
      if (dS === drag.lastDS && dM === drag.lastDM) return;
      const prevDM = drag.lastDM;
      drag.lastDS = dS;
      drag.lastDM = dM;
      const gmap = new Map(drag.group.map((g) => [g.id, g]));
      setProject((p) => ({
        ...p,
        notes: p.notes.map((n) => {
          const g = gmap.get(n.id);
          if (!g) return n;
          return {
            ...n,
            start: Math.max(0, g.start + dS),
            midi: g.midi + dM,
          };
        }),
      }));
      // the held audition tone tracks the pitch under the drag in real
      // time, and a readout shows pitch + cents at the drag position
      const cents = project.notes.find((n) => n.id === drag.id)?.cents ?? 0;
      setDragTip({
        x: targetStart * cellW,
        y: (TOP_MIDI - targetMidi) * rowH,
        text: cents !== 0 ? `${noteName(targetMidi)} ${cents > 0 ? "+" : ""}${cents}¢` : noteName(targetMidi),
      });
      if (dM !== prevDM) updatePreview(targetMidi, cents);
      return;
    }
    if (drag.kind === "resize") {
      const cur = projectRef.current.notes.find((n) => n.id === drag.id);
      if (!cur) return;
      const duration = resizeDuration(cur.start, pos.stepFloat, snapStep);
      if (duration !== null && duration !== cur.duration) {
        updateNote(drag.id, { duration });
        setDragTip({
          x: cur.start * cellW,
          y: (TOP_MIDI - cur.midi) * rowH,
          text: `${noteName(cur.midi)} ・ 長さ${fmtBeats(duration)}拍`,
        });
      }
      return;
    }
    if (drag.kind === "textmove") {
      setProject((p) => ({
        ...p,
        texts: p.texts.map((t) =>
          t.id === drag.id ? { ...t, x: clamp(pos.beats - drag.offX, 0, TOTAL_BARS * BEATS_PER_BAR), y: clamp(pos.pitchFloat - drag.offY, BOTTOM_MIDI, TOP_MIDI + 1) } : t,
        ),
      }));
    }
  };

  // ---------- edge auto-scroll ----------
  // While a drag is active and the pointer sits in the edge zone of the
  // visible roll, keep scrolling that way (faster the closer to the edge,
  // like a typical DAW) and re-apply the drag so the note / selection /
  // stroke follows into the newly revealed area.
  const applyDragRef = useRef(applyDrag);
  applyDragRef.current = applyDrag;
  const edgeSpeed = (over: number) =>
    Math.min(18, 2 + Math.round((clamp(over, 0, EDGE_PX) / EDGE_PX) * 16));

  const startAutoScroll = () => {
    if (autoScrollRef.current !== null) return;
    const tick = () => {
      autoScrollRef.current = null;
      const sc = scrollRef.current;
      const lp = lastPointerRef.current;
      if (!sc || !lp || !dragRef.current || panRef.current) return;
      const r = sc.getBoundingClientRect();
      const leftEdge = r.left + KEY_W;
      const topEdge = r.top + RULER_H;
      let dx = 0;
      let dy = 0;
      if (lp.y < topEdge + EDGE_PX) dy = -edgeSpeed(topEdge + EDGE_PX - lp.y);
      else if (lp.y > r.bottom - EDGE_PX) dy = edgeSpeed(lp.y - (r.bottom - EDGE_PX));
      if (lp.x < leftEdge + EDGE_PX) dx = -edgeSpeed(leftEdge + EDGE_PX - lp.x);
      else if (lp.x > r.right - EDGE_PX) dx = edgeSpeed(lp.x - (r.right - EDGE_PX));
      if (dx === 0 && dy === 0) return;
      const x = sc.scrollLeft, y = sc.scrollTop;
      sc.scrollLeft += dx;
      sc.scrollTop += dy;
      if (x === sc.scrollLeft && y === sc.scrollTop) return;
      applyDragRef.current(lp.x, lp.y);
      autoScrollRef.current = requestAnimationFrame(tick);
    };
    autoScrollRef.current = requestAnimationFrame(tick);
  };

  const stopAutoScroll = () => {
    if (autoScrollRef.current !== null) {
      cancelAnimationFrame(autoScrollRef.current);
      autoScrollRef.current = null;
    }
  };

  const onGridMove = (e: React.PointerEvent) => {
    if (!trackRollPointer(e)) return;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    const ps = pressStartRef.current;
    if (ps && Math.hypot(e.clientX - ps.x, e.clientY - ps.y) > MOVE_THRESHOLD) {
      clearLongPress();
      tapCandidateRef.current = null;
      completedTapRef.current = null;
    } else if (tapCandidateRef.current) {
      // Keep tap candidates free of accidental resize or move from jitter.
      return;
    }
    if (dragRef.current && dragRef.current.kind !== "handpan") startAutoScroll();
    applyDrag(e.clientX, e.clientY);
  };

  const onGridUp = (e: React.PointerEvent) => {
    if (!endRollPointer(e.pointerId)) return;
    stopAutoScroll();
    setDragTip(null);
    if (e.type !== "pointerup") { cancelDragForPan(); return; }
    const tap = tapCandidateRef.current;
    tapCandidateRef.current = null;
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= MOVE_THRESHOLD) {
      const previous = completedTapRef.current;
      const pos = posFromClient(e.clientX, e.clientY);
      const now = performance.now();
      const double = previous && previous.tool === tap.tool &&
        previous.noteId === tap.noteId && now - previous.time < 350 &&
        Math.hypot(tap.x - previous.x, tap.y - previous.y) < 28;
      if (pos && tap.tool === "select") {
        if (double) {
          if (tap.noteId) deleteNote(tap.noteId);
          else createNoteAt(pos.midi, pos.stepFloat);
        } else {
          setSelectedIds(tap.noteId ? [tap.noteId] : []);
          setPrimaryId(tap.noteId);
          setSelectedTextId(null);
        }
        completedTapRef.current = double ? null : { ...tap, time: now };
        setSelRect(null);
        dragRef.current = null;
      } else if (pos && tap.tool === "note") {
        let noteId = tap.noteId;
        if (dragRef.current?.kind === "pending") {
          noteId = createNoteAt(pos.midi, pos.stepFloat).id;
          dragRef.current = null;
        }
        if (double && noteId) setNoteMenuId(noteId);
        completedTapRef.current = double ? null : { ...tap, noteId, time: now };
      }
    } else {
      completedTapRef.current = null;
    }
    clearLongPress();
    const drag = dragRef.current;
    if (drag?.kind === "pen" && strokeRef.current) {
      const s = strokeRef.current;
      if (s.points.length > 1) setProject((p) => ({ ...p, strokes: [...p.strokes, s] }));
      strokeRef.current = null;
      setCurrentStroke(null);
    } else if (drag?.kind === "pending") {
      // plain tap on an empty cell: create the note
      createNoteAt(drag.midi, drag.stepFloat);
    } else if (drag?.kind === "select") {
      const ids = selRect ? notesInRect(selRect).map((n) => n.id) : [];
      setSelectedIds(ids);
      setPrimaryId(ids[0] ?? null);
      if (ids.length > 0) setSelectedTextId(null);
      setSelRect(null);
    }
    finishEdit("gesture");
    dragRef.current = null;
    dragSnapshotRef.current = null;
    stopPreview();
  };

  // A release outside the captured surface, lost capture or window blur
  // must abandon an unfinished edit and stop any held audition.
  const abandonRollRef = useRef<(id?: number) => void>(() => {});
  abandonRollRef.current = (id?: number) => {
    if (id !== undefined && !pointersRef.current.has(id)) return;
    if (id === undefined) {
      pointersRef.current.clear();
      pinchPairRef.current = null;
      pinchRef.current = null;
      panRef.current = null;
      suppressRollRef.current = false;
    } else {
      endRollPointer(id);
    }
    cancelDragForPan();
    keyDragRef.current = null;
  };
  useEffect(() => {
    const prune = (e: PointerEvent) => abandonRollRef.current(e.pointerId);
    const blur = () => abandonRollRef.current();
    window.addEventListener("pointerup", prune);
    window.addEventListener("pointercancel", prune);
    window.addEventListener("lostpointercapture", prune);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointerup", prune);
      window.removeEventListener("pointercancel", prune);
      window.removeEventListener("lostpointercapture", prune);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input,textarea,select,[contenteditable=true]")) return;
      if (e.key === "Escape") {
        if (helpOpen) { setHelpOpen(false); e.preventDefault(); return; }
        if (menuOpen) { setMenuOpen(false); e.preventDefault(); return; }
        if (bpmOpen) { setBpmOpen(false); e.preventDefault(); return; }
        if (centPopClick) { setCentPopOpen(false); setCentPopClick(false); centBtnRef.current?.focus(); e.preventDefault(); return; }
        if (magnetPopClick) { setMagnetPopOpen(false); setMagnetPopClick(false); magnetBtnRef.current?.focus(); e.preventDefault(); return; }
      }
      if (helpOpen || menuOpen || bpmOpen || centPopClick || magnetPopClick || target?.closest("[aria-modal=true]")) return;
      if (e.code === "Space" && target?.closest("button,[role=button],[role=option]")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (mod && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        redo();
      } else if (mod && (e.key === "x" || e.key === "X")) {
        if (selectedIds.length > 0) {
          e.preventDefault();
          copyNotes(selectedIds);
          deleteSelected();
        }
      } else if (mod && (e.key === "c" || e.key === "C")) {
        if (selectedIds.length > 0) {
          e.preventDefault();
          copyNotes(selectedIds);
        }
      } else if (mod && (e.key === "v" || e.key === "V")) {
        e.preventDefault();
        pasteNotes();
      } else if (mod && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        duplicateSelected();
      } else if (mod && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        const ids = project.notes.map((n) => n.id);
        setSelectedIds(ids);
        setPrimaryId(ids[0] ?? null);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedIds.length > 0) {
          e.preventDefault();
          deleteSelected();
        } else if (selectedTextId) {
          e.preventDefault();
          deleteText(selectedTextId);
        }
      } else if (e.key === "Escape") {
        setSelectedIds([]);
        setPrimaryId(null);
        setSelectedTextId(null);
        setEditingTextId(null);
        setNoteMenuId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (loadError) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--bg)] px-4 text-center">
        <p className="text-sm text-[var(--text)]">読み込みに失敗しました。</p>
        <p className="text-xs text-[var(--dim)]">保存データは変更していません。範囲外・破損データはバックアップして保全してください。</p>
        {readStoredRaw() !== null && <button type="button" onClick={() => { const raw = readStoredRaw(); if (raw !== null) downloadProjectBackup(raw); }} className="rounded-lg bg-[var(--surface2)] px-4 py-2 text-sm">保存データをバックアップ</button>}
        <button
          type="button"
          onClick={reload}
          className="rounded-lg bg-[var(--surface2)] px-4 py-2 text-sm text-[var(--text)]"
        >
          再読み込み
        </button>
      </div>
    );
  }

  // ---------- long-press tooltip (shared) ----------
  // Holding an icon-only control still for ~0.5s shows its name + a
  // one-liner in a small tooltip near the button; moving past the
  // shared threshold cancels it (the same stillness rule as every
  // other long-press), and releasing hides it. When the tooltip was
  // shown, that press's click is suppressed (tipClickGuard), so
  // reading the explanation never triggers the control. Controls with
  // their own press-and-drag lists (magnet magnet, ¢ cents) do NOT use
  // this — their list takes priority and opens immediately.
  const clearTipTimer = () => {
    if (tipTimerRef.current) {
      window.clearTimeout(tipTimerRef.current);
      tipTimerRef.current = null;
    }
  };
  const tipClickGuard = (key: string) => {
    if (tipSuppressRef.current === key) {
      tipSuppressRef.current = null;
      return true;
    }
    return false;
  };
  const tipProps = (key: string, text: string) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      tipSuppressRef.current = null;
      tipStartRef.current = { x: e.clientX, y: e.clientY };
      clearTipTimer();
      const el = e.currentTarget;
      tipTimerRef.current = window.setTimeout(() => {
        tipTimerRef.current = null;
        const r = el.getBoundingClientRect();
        const above = r.top > 150;
        setTip({
          text,
          left: clamp(r.left + r.width / 2, 76, window.innerWidth - 76),
          top: above ? r.top - 6 : r.bottom + 6,
          above,
        });
        tipSuppressRef.current = key;
      }, 520);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === "Enter" || e.key === " ") tipSuppressRef.current = null; },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const s = tipStartRef.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_THRESHOLD) clearTipTimer();
    },
    onPointerUp: () => { clearTipTimer(); setTip(null); },
    onPointerCancel: () => { clearTipTimer(); setTip(null); },
    onPointerLeave: () => { clearTipTimer(); setTip(null); },
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => e.preventDefault(),
  });

  // Icon-only tool button: 32dp visual, selected state shown by colour
  // + underline dot (no text label taking width; name lives in
  // aria-label / title and in the long-press tooltip).
  const toolBtn = (t: Tool, icon: ReactNode, label: string) => (
    <button
      key={t}
      type="button"
      title={label}
      aria-label={`ツール: ${label}`}
      aria-pressed={tool === t}
      {...tipProps(`tool-${t}`, label)}
      onClick={() => {
        if (tipClickGuard(`tool-${t}`)) return;
        setTool(t);
        setConfirmClear(null);
        setNoteMenuId(null);
      }}
      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[15px] ${
        tool === t ? "bg-[#b6f09c] text-black" : "bg-[var(--surface2)] text-[var(--text)]"
      }`}
    >
      {icon}
      {tool === t && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-current" />}
    </button>
  );
  const iconBtn = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    opts?: { pressed?: boolean; disabled?: boolean; accent?: boolean },
  ) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={opts?.pressed}
      disabled={opts?.disabled}
      {...tipProps(label, label)}
      onClick={() => {
        if (tipClickGuard(label)) return;
        onClick();
      }}
      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[15px] disabled:opacity-40 ${
        opts?.accent || opts?.pressed ? "bg-[#5eead4] font-bold text-black" : "bg-[var(--surface2)] text-[var(--text)]"
      }`}
    >
      {icon}
      {/* ON state is shown by a dot as well as colour, so toggles
          (loop / follow / snap / memo visibility) read without colour */}
      {opts?.pressed && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-current" />}
    </button>
  );

  // Memo coordinates are GRID coordinates: x is clamped at the grid
  // origin when rendering too, so a memo stored (by an older build or
  // an over-the-keys drag) with x < 0 renders flush at the grid's left
  // edge instead of spilling onto the piano keys. Data is untouched.
  const strokeToPoints = (s: Stroke) =>
    s.points.map((pt) => `${Math.max(0, pt.x * STEPS_PER_BEAT * cellW)},${(TOP_MIDI + 1 - pt.y) * rowH}`).join(" ");

  const endKeyPointer = (pointerId: number) => {
    if (!endRollPointer(pointerId)) return;
    keyDragRef.current = null;
    stopPreview();
  };

  const menuNote = noteMenuId ? project.notes.find((n) => n.id === noteMenuId) ?? null : null;

  // Metronome visual feedback: during the first part of each beat
  // while playing, the tempo button (and the metronome toggle inside
  // its popover) flashes — the bar's first beat in the accent colour —
  // so the click is visible as well as audible.
  const beatFloat = playStep / STEPS_PER_BEAT;
  const metroFlash = metroOn && playing && beatFloat % 1 < 0.35;
  const metroAccent = Math.floor(beatFloat) % BEATS_PER_BAR === 0;

  return (
    <div className="app-root flex h-dvh flex-col bg-[var(--bg)] text-[var(--text)]">

      {/* compact top bar: transport + BPM + help + menu only. Everything
          else lives in the one-line toolbar, the … menu, the help modal,
          or the cents bottom sheet, so the roll keeps the height. */}
      <header className="relative z-40 shrink-0 border-b border-[var(--border)] bg-[var(--surface)] pt-safe">
        {/* row 1: transport + BPM (number only) + follow + help + menu.
            The seek bar is gone as its own row — seeking lives on the
            ruler, which also shows progress and the loop range. */}
        <div className="relative flex h-[44px] items-center gap-0.5 px-1.5">
          <button
            type="button"
            aria-label={playing ? "一時停止" : "再生"}
            {...tipProps("play", "再生 / 一時停止")}
            onClick={() => {
              if (tipClickGuard("play")) return;
              togglePlay();
            }}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#b6f09c] text-sm font-bold text-black"
          >
            {playing ? <IconPause size={17} /> : <IconPlay size={17} />}
          </button>
          {iconBtn("停止", <IconStop size={15} />, () => stopPlay(true))}
          {iconBtn(loopRange ? "ループ再生(範囲指定あり)" : "ループ再生", <IconRepeat size={17} />, () => setLoop((v) => !v), { pressed: loop })}
          {iconBtn("元に戻す", <IconUndo size={17} />, undo, { disabled: !histState.canUndo })}
          {iconBtn("やり直し", <IconRedo size={17} />, redo, { disabled: !histState.canRedo })}
          {/* Top bar shows the tempo NUMBER only — the word "BPM"
              lives inside the settings popover it opens. While the
              metronome is on and playing, the button pulses on each
              beat (accent colour on the bar's first beat): the flash
              feedback without a note icon on the bar. */}
          <button
            type="button"
            title="テンポ設定"
            aria-label={`BPM ${project.bpm}(タップで調整)`}
            aria-expanded={bpmOpen}
            onClick={() => { setBpmOpen((v) => !v); setMenuOpen(false); }}
            className={`flex h-8 shrink-0 items-center rounded-lg px-1.5 font-mono text-[13px] ${
              metroFlash
                ? metroAccent
                  ? "bg-[#ffb454] font-bold text-black"
                  : "bg-[#5eead4] font-bold text-black"
                : "bg-[var(--surface2)] text-[var(--text)]"
            }`}
          >
            {project.bpm}
          </button>
          {iconBtn("再生ヘッドに追従", <IconFollow size={17} />, () => setFollowPlay((v) => !v), { pressed: followPlay })}
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              title="ヘルプ"
              aria-label="ヘルプ(操作説明を開く)"
              aria-expanded={helpOpen}
              {...tipProps("help", "ヘルプ(操作説明を開く)")}
              onClick={() => { if (tipClickGuard("help")) return; setHelpOpen(true); setMenuOpen(false); setBpmOpen(false); }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface2)] text-sm font-bold text-[var(--text)]"
            >
              <IconInfo size={17} />
            </button>
            <button
              type="button"
              title="メニュー"
              aria-label={`メニュー(音量・ズーム・移動・書き出し)${overflowCount ? ` 旧版の終端超過 ${overflowCount}件` : ""}${recoveries.length ? ` 未確定の保存 ${recoveries.length}件` : ""}`}
              aria-expanded={menuOpen}
              {...tipProps("menu", "メニュー(音量・ズーム・移動・書き出し)")}
              onClick={() => { if (tipClickGuard("menu")) return; setMenuOpen((v) => !v); setBpmOpen(false); }}
              className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--surface2)] text-base font-bold text-[var(--text)]"
            >
              <IconMenuDots size={18} />
              {(overflowCount > 0 || recoveries.length > 0) && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ffb454] px-0.5 text-[10px] text-black">!</span>}
            </button>
          </span>

          {/* BPM popover: numbers are adjusted here, not on screen */}
          {bpmOpen && (
            <div
              role="dialog"
              aria-label="BPM調整"
              className="absolute left-1.5 top-full z-50 w-64 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-48px-env(safe-area-inset-top,0px))] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 shadow-2xl"
            >
              <p className="mb-2 text-xs font-bold text-[var(--dim)]">BPM(テンポ)</p>
              <div className="flex items-center gap-2">
                <button type="button" aria-label="BPMを下げる" onClick={() => setProject((p) => ({ ...p, bpm: clamp(p.bpm - 1, BPM_MIN, BPM_MAX) }))} className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--surface)]"><IconMinus size={16} /></button>
                <input
                  aria-label="BPM"
                  type="number"
                  step="any"
                  min={BPM_MIN}
                  max={BPM_MAX}
                  value={bpmDraft ?? project.bpm}
                  onFocus={() => { bpmCancelRef.current = false; setBpmDraft(String(project.bpm)); }}
                  onBlur={(e) => { const raw = e.currentTarget.value; const v = Number(raw); if (!bpmCancelRef.current && raw.trim() && Number.isFinite(v)) setProject(p => ({ ...p, bpm: clamp(v, BPM_MIN, BPM_MAX) })); setBpmDraft(null); bpmCancelRef.current = false; }}
                  onChange={(e) => setBpmDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { bpmCancelRef.current = true; e.stopPropagation(); e.currentTarget.blur(); } }}
                  className="w-16 rounded-md bg-[var(--surface)] px-1 py-1.5 text-center font-mono text-[var(--text)]"
                />
                <button type="button" aria-label="BPMを上げる" onClick={() => setProject((p) => ({ ...p, bpm: clamp(p.bpm + 1, BPM_MIN, BPM_MAX) }))} className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--surface)]"><IconPlus size={16} /></button>
                <button type="button" aria-label="BPM調整を閉じる" onClick={() => setBpmOpen(false)} className="ml-auto flex h-8 w-8 items-center justify-center rounded-md bg-[var(--surface)] text-[var(--dim)]"><IconX size={15} /></button>
              </div>
              <input
                aria-label="BPMスライダー"
                type="range"
                min={BPM_MIN}
                max={BPM_MAX}
                value={project.bpm}
                onPointerDown={() => beginEdit("bpm-slider")}
                onPointerUp={() => finishEdit("bpm-slider")}
                onPointerCancel={() => finishEdit("bpm-slider", false)}
                onChange={(e) => setProject((p) => ({ ...p, bpm: Number(e.target.value) }))}
                className="mt-2 w-full"
              />
              {/* The metronome lives HERE, in the tempo settings — a
                  pendulum-metronome icon plus its name in words, so
                  nobody has to guess what a note glyph meant. */}
              <button
                type="button"
                aria-label={`メトロノーム ${metroOn ? "ON" : "OFF"}`}
                aria-pressed={metroOn}
                onClick={() => setMetroOn((v) => !v)}
                className="mt-3 flex w-full items-center justify-between rounded-lg bg-[var(--surface)] px-3 py-2 text-sm"
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-md ${
                      metroFlash
                        ? metroAccent
                          ? "bg-[#ffb454] text-black"
                          : "bg-[#5eead4] text-black"
                        : metroOn
                          ? "text-[#5eead4]"
                          : "text-[var(--text)]"
                    }`}
                  >
                    <IconMetronome size={18} />
                  </span>
                  メトロノーム
                </span>
                <span className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
                  {metroOn && <span className="h-1.5 w-1.5 rounded-full bg-[#5eead4]" aria-hidden="true" />}
                  {metroOn ? "ON" : "OFF"}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* row 2: icon-only toolbar (tools + undo/redo + snap). Rare
            actions live in the … menu or the selection sheet. */}
        <div className="roll-scroll flex h-[40px] flex-nowrap items-center gap-0.5 overflow-x-auto border-t border-[var(--border)] px-1">
          {toolBtn("select", <IconMousePointer size={17} />, "選択(ドラッグで範囲選択、ダブルタップで配置/消去)")}
          {toolBtn("note", <IconPencil size={17} />, "ノート")}
          {toolBtn("hand", <IconHand size={17} />, "手(1本指で画面移動)")}
          {toolBtn("pen", <IconPen size={17} />, "ペン")}
          {toolBtn("text", <IconType size={17} />, "テキスト")}
          {toolBtn("erase", <IconEraser size={17} />, "消しゴム(なぞって消す)")}
          {/* Pen colours are NOT here any more: they live in their
              own floating palette panel over the roll's top-right
              (rendered with the roll, pen tool only). */}

          {/* magnet magnet = quantize: press-and-drag opens the FL-labelled
              snap list (see the fixed overlay rendered at the root).
              The current interval shows small beside it. Undo/Redo
              moved to the top row, so they are not repeated here. */}
          <span className="flex shrink-0 items-center gap-0.5">
            <button
              ref={magnetBtnRef}
              type="button"
              title="クオンタイズ(磁石)"
              aria-label={`クオンタイズ(磁石) 現在${SNAP_ITEMS[snapIdx]?.label ?? "(none)"}(押しっぱなしでドラッグして選択)`}
              aria-expanded={magnetPopOpen}
              aria-pressed={snapOn}
              onPointerDown={magnetPressStart}
              onPointerMove={magnetPressMove}
              onPointerUp={magnetPressEnd}
              onPointerCancel={magnetPressEnd}
              onLostPointerCapture={magnetPressEnd}
              onClick={magnetClick}
              className={`relative flex h-8 w-8 shrink-0 touch-none items-center justify-center rounded-lg text-[15px] ${
                snapOn ? "bg-[#5eead4] font-bold text-black" : "bg-[var(--surface2)] text-[var(--text)]"
              }`}
            >
              <IconMagnet size={17} />
              {snapOn && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-current" />}
            </button>
            <span aria-hidden="true" className="max-w-14 truncate font-mono text-[10px] text-[var(--dim)]">
              {SNAP_ITEMS[snapIdx]?.label ?? "(none)"}
            </span>
          </span>
          {/* Memo-layer visibility: a memo (note + pencil) icon, NOT
              an eye. OFF state = dimmed icon with a diagonal slash,
              so the state reads without colour alone. */}
          <button
            type="button"
            title="メモ・手書きの表示切替"
            aria-label="メモ・手書きの表示切替"
            aria-pressed={showMemos}
            {...tipProps("メモ・手書きの表示切替", "メモ・手書きの表示切替")}
            onClick={() => {
              if (tipClickGuard("メモ・手書きの表示切替")) return;
              setShowMemos((v) => !v);
            }}
            className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              showMemos ? "bg-[var(--surface2)] text-[var(--text)]" : "bg-[var(--surface2)] text-[var(--dim)] opacity-60"
            }`}
          >
            <IconMemo size={17} />
            {!showMemos && (
              <span aria-hidden="true" className="absolute left-1/2 top-1/2 h-[2px] w-6 -translate-x-1/2 -translate-y-1/2 -rotate-45 rounded bg-current" />
            )}
            {showMemos && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-current" />}
          </button>

          {selectedIds.length > 0 && (
            <span className="flex shrink-0 items-center gap-1" role="group" aria-label="選択中のノート操作">
              <span className="px-1 text-[11px] text-[var(--dim)]">{selectedIds.length}件</span>
              {iconBtn("選択ノートをコピー", <IconCopy size={16} />, () => copyNotes(selectedIds))}
              {iconBtn("選択ノートを切り取り", <IconScissors size={16} />, () => { copyNotes(selectedIds); deleteSelected(); })}
              {iconBtn("選択ノートを複製", <IconCopyPlus size={16} />, duplicateSelected)}
              {iconBtn("選択ノートを削除", <IconTrash size={16} />, deleteSelected)}
              {iconBtn("選択を解除", <IconX size={16} />, () => { setSelectedIds([]); setPrimaryId(null); setNoteMenuId(null); })}
            </span>
          )}
          {hasClipboard && iconBtn("ノートを貼り付け(再生位置へ)", <IconPaste size={16} />, pasteNotes)}
        </div>

        {/* … menu: low-frequency controls live here, not on screen */}
        {menuOpen && (
          <div
            role="dialog"
            aria-label="メニュー"
            className="absolute right-2 top-full z-50 w-72 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-86px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">メニュー</span>
              <button
                type="button"
                aria-label="メニューを閉じる"
                onClick={() => setMenuOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--surface)] text-[var(--dim)]"
              >
                <IconX size={14} />
              </button>
            </div>

            <label className="mt-3 flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-[var(--dim)]">音量</span>
              <input
                aria-label="音量"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="min-w-0 flex-1"
              />
            </label>

            <div className="mt-3 flex items-center gap-1 text-sm" role="group" aria-label="ズーム">
              <span className="w-14 shrink-0 text-[var(--dim)]">ズーム</span>
              <span className="text-[var(--dim)]">横</span>
              <button type="button" aria-label="横ズーム縮小" onClick={() => setCellW((v) => clamp(v - 3, CELL_MIN, CELL_MAX))} className="flex items-center justify-center rounded-md bg-[var(--surface)] px-2.5 py-1.5"><IconMinus size={14} /></button>
              <button type="button" aria-label="横ズーム拡大" onClick={() => setCellW((v) => clamp(v + 3, CELL_MIN, CELL_MAX))} className="flex items-center justify-center rounded-md bg-[var(--surface)] px-2.5 py-1.5"><IconPlus size={14} /></button>
              <span className="ml-1 text-[var(--dim)]">縦</span>
              <button type="button" aria-label="縦ズーム縮小" onClick={() => setRowH((v) => clamp(v - 3, ROW_MIN, ROW_MAX))} className="flex items-center justify-center rounded-md bg-[var(--surface)] px-2.5 py-1.5"><IconMinus size={14} /></button>
              <button type="button" aria-label="縦ズーム拡大" onClick={() => setRowH((v) => clamp(v + 3, ROW_MIN, ROW_MAX))} className="flex items-center justify-center rounded-md bg-[var(--surface)] px-2.5 py-1.5"><IconPlus size={14} /></button>
            </div>
            <div className="mt-2 flex gap-2">
              <button type="button" aria-label="全体表示(全ノートが収まる縮尺)" onClick={() => { zoomToFit(); setMenuOpen(false); }} className="flex-1 rounded-lg bg-[var(--surface)] px-3 py-2 text-sm">全体表示</button>
              <button type="button" aria-label="表示をリセット" onClick={() => { resetView(); setMenuOpen(false); }} className="flex-1 rounded-lg bg-[var(--surface)] px-3 py-2 text-sm">リセット</button>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label="表示位置へ移動">
              <button type="button" aria-label="先頭へ移動" onClick={() => scrollToStep(0)} className="rounded-lg bg-[var(--surface)] px-1 py-2 text-xs">先頭へ</button>
              <button type="button" aria-label="末尾へ移動" onClick={() => { const sc = scrollRef.current; if (sc) sc.scrollLeft = sc.scrollWidth; }} className="rounded-lg bg-[var(--surface)] px-1 py-2 text-xs">末尾へ</button>
              <button type="button" aria-label="最初のノートへ移動" onClick={() => { const f = project.notes.length ? [...project.notes].sort((a, b) => a.start - b.start)[0] : undefined; if (f) scrollToStep(f.start, f.midi); }} className="rounded-lg bg-[var(--surface)] px-1 py-2 text-xs">最初の音</button>
              <button type="button" aria-label="中央Cへ移動" onClick={() => scrollToStep(playStepRef.current, 60)} className="rounded-lg bg-[var(--surface)] px-1 py-2 text-xs">中央C</button>
            </div>

            <div className="mt-3 flex flex-col gap-1.5">
              <button
                type="button"
                aria-label="ノート名とセント表示の切替"
                aria-pressed={showLabels}
                onClick={() => setShowLabels((v) => !v)}
                className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-3 py-2 text-sm"
              >
                <span>ノート名/セント表示</span>
                <span className="text-xs text-[var(--dim)]">{showLabels ? "ON" : "OFF"}</span>
              </button>
              <button
                type="button"
                aria-label="スクラブ試聴の切替"
                aria-pressed={scrubAudition}
                onClick={() => setScrubAudition((v) => !v)}
                className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-3 py-2 text-sm"
              >
                <span>スクラブ試聴(ルーラー)</span>
                <span className="text-xs text-[var(--dim)]">{scrubAudition ? "ON" : "OFF"}</span>
              </button>
              {loopRange ? (
                <div className="rounded-lg bg-[var(--surface)] px-3 py-2">
                  <div className="flex items-center justify-between text-sm">
                    <span>ループ開始</span>
                    <span className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="ループ開始を1ステップ前へ"
                        onClick={() => setLoopRange((r) => (r ? { ...r, start: clamp(r.start - 1, 0, r.end - 1) } : r))}
                        className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"
                      >
                        <IconMinus size={14} />
                      </button>
                      <span className="w-14 text-center font-mono text-xs">{fmtBeats(loopRange.start)}拍</span>
                      <button
                        type="button"
                        aria-label="ループ開始を1ステップ後ろへ"
                        onClick={() => setLoopRange((r) => (r ? { ...r, start: clamp(r.start + 1, 0, r.end - 1) } : r))}
                        className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"
                      >
                        <IconPlus size={14} />
                      </button>
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-sm">
                    <span>ループ終了</span>
                    <span className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="ループ終了を1ステップ前へ"
                        onClick={() => setLoopRange((r) => (r ? { ...r, end: clamp(r.end - 1, r.start + 1, TOTAL_STEPS) } : r))}
                        className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"
                      >
                        <IconMinus size={14} />
                      </button>
                      <span className="w-14 text-center font-mono text-xs">{fmtBeats(loopRange.end)}拍</span>
                      <button
                        type="button"
                        aria-label="ループ終了を1ステップ後ろへ"
                        onClick={() => setLoopRange((r) => (r ? { ...r, end: clamp(r.end + 1, r.start + 1, TOTAL_STEPS) } : r))}
                        className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"
                      >
                        <IconPlus size={14} />
                      </button>
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="ループ範囲をクリア"
                    onClick={() => setLoopRange(null)}
                    className="mt-2 w-full rounded-lg bg-[var(--surface2)] px-3 py-1.5 text-xs text-[var(--dim)]"
                  >
                    ループ範囲をクリア({fmtBeats(loopRange.start)}–{fmtBeats(loopRange.end)}拍)
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="ループ範囲を作成(再生位置の小節から1小節)"
                  onClick={createLoopAtPlayhead}
                  className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  <span>ループ範囲を作成</span>
                  <span className="text-xs text-[var(--dim)]">再生位置の1小節</span>
                </button>
              )}
              <button
                type="button"
                aria-label="MIDIファイルで書き出し"
                onClick={exportMidi}
                className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-3 py-2 text-sm"
              >
                <span>MIDI書き出し (.mid)</span>
                <span className="text-xs text-[var(--dim)]">保存</span>
              </button>
            </div>

            <p className="mt-3 text-xs text-[var(--dim)]">
              ノート {project.notes.length} 件 / メモ {project.strokes.length + project.texts.length} 件 ・ {saveState}{viewSaveFailed ? " / 表示設定の保存失敗" : ""}
            </p>
            {overflowCount > 0 && <div role="status" className="mt-1 rounded bg-[var(--surface)] p-2 text-xs text-[#ffb454]">
              旧版の終端超過 {overflowCount}件：元の音価を保持。移動または右端で修正できます。
              <button type="button" onClick={backup} className="ml-1 underline">バックアップ</button>
            </div>}
            {!atomicSave && <p className="text-xs text-[var(--dim)]">このブラウザは同時保存の排他制御に非対応です。</p>}
            {recoveries.length > 0 && <div className="mt-2 rounded bg-[var(--surface)] p-2 text-xs text-[#ffb454]">
              <p>未確定の保存データ：{recoveries.length}件（別タブ・中断時の退避）</p>
              {recoveries.map((d,i) => <div key={d.key} className="mt-1 flex flex-wrap gap-2">
                <button type="button" onClick={() => downloadProjectBackup(d.raw)} className="underline">退避データ {i+1} をバックアップ</button>
                {canRestore(d) && <button type="button" onClick={() => restorePending(d)} className="underline">退避データ {i+1} を復元</button>}
              </div>)}
            </div>}
            {saveError && <div role="alert" className="text-xs mt-1 text-red-300">{saveError} <button type="button" onClick={backup} className="underline">編集データをバックアップ</button></div>}

            <div className="mt-3 flex gap-2 border-t border-[var(--border)] pt-3">
              <button
                type="button"
                aria-label="メモを全て消去"
                onClick={() => {
                  if (confirmClear === "memos") {
                    setProject((p) => ({ ...p, strokes: [], texts: [] }));
                    setSelectedTextId(null);
                    setEditingTextId(null);
                    setConfirmClear(null);
                    setMenuOpen(false);
                  } else setConfirmClear("memos");
                }}
                className={`flex-1 rounded-lg px-3 py-2 text-sm ${confirmClear === "memos" ? "bg-red-500 font-bold text-white" : "bg-[var(--surface)] text-[var(--text)]"}`}
              >
                {confirmClear === "memos" ? "本当にメモ全消去?" : "メモ全消去"}
              </button>
              <button
                type="button"
                aria-label="ノートを全て消去"
                onClick={() => {
                  if (confirmClear === "notes") {
                    setProject((p) => ({ ...p, notes: [] }));
                    setSelectedIds([]);
                    setPrimaryId(null);
                    setNoteMenuId(null);
                    setConfirmClear(null);
                    setMenuOpen(false);
                  } else setConfirmClear("notes");
                }}
                className={`flex-1 rounded-lg px-3 py-2 text-sm ${confirmClear === "notes" ? "bg-red-500 font-bold text-white" : "bg-[var(--surface)] text-[var(--text)]"}`}
              >
                {confirmClear === "notes" ? "本当にノート全消去?" : "ノート全消去"}
              </button>
            </div>
          </div>
        )}
      </header>

      {saveError && !menuOpen && (
        <div role="alert" className="absolute left-2 right-2 top-24 z-50 rounded-lg border border-red-500/60 bg-[var(--surface2)] p-2 text-xs shadow-lg">
          <p>保存できない状態です。{saveError}</p>
          <div className="flex gap-2 mt-1">
            <button type="button" onClick={backup} className="rounded bg-[var(--surface)] px-2">編集データをバックアップ</button>
            <button type="button" onClick={retrySave} className="rounded bg-[var(--surface)] px-2">再試行</button>
          </div>
        </div>
      )}

      {audioError && <div role="status" className="shrink-0 bg-[var(--surface2)] px-2 py-1 text-xs text-red-300">音声を開始できませんでした。再生または試聴を再試行してください。</div>}

      {/* piano roll */}
      <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} className="roll-scroll h-full touch-none overflow-auto" onScroll={onScrollSave}>
        <div style={{ width: KEY_W + gridW }}>
          {/* ruler */}
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
            <div
              className="sticky left-0 z-30 shrink-0 border-b border-r border-[var(--border)] bg-[var(--surface)]"
              style={{ width: KEY_W }}
            />
            <div
              className="relative shrink-0 touch-none border-b border-[var(--border)] bg-[var(--surface)]"
              style={{ width: gridW }}
              role="button"
              aria-label="再生位置を設定(ドラッグでシークと試聴、ループ範囲は両端のハンドルで調整、ダブルタップで全体表示)"
              onPointerDown={(e) => {
                try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const step = clamp((e.clientX - rect.left) / cellW, 0, TOTAL_STEPS);
                // Seek/scrub ONLY. There is deliberately no long-press
                // timer here: no matter how long or how far this drag
                // lasts, it can never turn into a loop-range edit.
                rulerRef.current = { scrubbing: true };
                if (playing) cancelPlayback();
                seekTo(step);
                updateScrubAudition(step);
              }}
              onPointerMove={(e) => {
                if (!rulerRef.current?.scrubbing) return;
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const step = clamp((e.clientX - rect.left) / cellW, 0, TOTAL_STEPS);
                seekTo(step);
                updateScrubAudition(step);
              }}
              onPointerUp={finishScrub}
              onPointerCancel={finishScrub}
              onDoubleClick={() => zoomToFit()}
            >
              {Array.from({ length: TOTAL_BARS }, (_, b) => (
                <span
                  key={b}
                  className="absolute top-0 border-l border-[var(--border)] pl-1 font-mono text-[11px] text-[var(--dim)]"
                  style={{ left: b * BEATS_PER_BAR * STEPS_PER_BEAT * cellW, height: RULER_H, lineHeight: `${RULER_H}px` }}
                >
                  {b + 1}
                </span>
              ))}
              {/* played progress + loop range, drawn on the ruler itself */}
              <div className="pointer-events-none absolute bottom-0 left-0 h-[3px] bg-[#ffb454]/70" style={{ width: playStep * cellW }} />
              {loopRange && (
                <div
                  className="pointer-events-none absolute top-0 h-full border-x border-[#5eead4]/70 bg-[#5eead4]/25"
                  style={{ left: loopRange.start * cellW, width: Math.max(2, (loopRange.end - loopRange.start) * cellW) }}
                />
              )}
              <div
                className="absolute top-0 h-full w-[2px] bg-[#ffb454]"
                style={{ left: playStep * cellW - 1 }}
              />
              {/* loop edge handles: the only draggable parts of the loop
                  range. Visually a slim tab, but the touch target is
                  28px wide and the full ruler height. Start/end differ
                  by glyph, tab shape (rounded side + dark inner edge),
                  and aria label — not by colour alone. Edges clamp
                  against each other (start < end), never cross. */}
              {loopRange &&
                (["start", "end"] as const).map((edge) => {
                  const val = edge === "start" ? loopRange.start : loopRange.end;
                  const x = val * cellW;
                  const moveEdge = (step: number) =>
                    setLoopRange((r) =>
                      !r
                        ? r
                        : edge === "start"
                          ? { start: clamp(step, 0, r.end - 1), end: r.end }
                          : { start: r.start, end: clamp(step, r.start + 1, TOTAL_STEPS) },
                    );
                  return (
                    <div
                      key={edge}
                      role="slider"
                      tabIndex={0}
                      aria-label={edge === "start" ? "ループ開始位置ハンドル(ドラッグまたは矢印キーで調整)" : "ループ終了位置ハンドル(ドラッグまたは矢印キーで調整)"}
                      aria-valuemin={0}
                      aria-valuemax={TOTAL_STEPS}
                      aria-valuenow={val}
                      aria-valuetext={`${fmtBeats(val)}拍`}
                      className="absolute top-0 z-10 flex h-full touch-none items-center justify-center"
                      style={{ left: (() => {
                        const start = clamp(loopRange.start * cellW - 14, 0, Math.max(0, gridW - 56));
                        const end = clamp(loopRange.end * cellW - 14, start + 28, Math.max(start + 28, gridW - 28));
                        return edge === "start" ? start : end;
                      })(), width: 28, cursor: "ew-resize" }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
                        const parent = (e.currentTarget as HTMLElement).parentElement;
                        if (!parent || loopHandleRef.current) return;
                        loopHandleRef.current = { edge, id: e.pointerId, offset: e.clientX - parent.getBoundingClientRect().left - x, before: { ...loopRange } };
                      }}
                      onPointerMove={(e) => {
                        if (loopHandleRef.current?.edge !== edge || loopHandleRef.current.id !== e.pointerId) return;
                        const parent = (e.currentTarget as HTMLElement).parentElement;
                        if (!parent) return;
                        const rect = parent.getBoundingClientRect();
                        moveEdge(clamp(Math.round((e.clientX - rect.left - loopHandleRef.current.offset) / cellW), 0, TOTAL_STEPS));
                      }}
                      onPointerUp={(e) => { if (loopHandleRef.current?.id === e.pointerId) loopHandleRef.current = null; }}
                      onPointerCancel={(e) => { const drag = loopHandleRef.current; if (drag?.id === e.pointerId) { loopHandleRef.current = null; setLoopRange(drag.before); } }}
                      onLostPointerCapture={(e) => { const drag = loopHandleRef.current; if (drag?.id === e.pointerId) { loopHandleRef.current = null; setLoopRange(drag.before); } }}
                      onKeyDown={(e) => {
                        const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                        if (!d) return;
                        e.preventDefault();
                        moveEdge(val + d);
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none flex h-full w-[13px] items-center justify-center bg-[#5eead4]/75 font-mono text-[9px] font-bold text-black ${
                          edge === "start"
                            ? "rounded-l-md border-r-2 border-r-black/70"
                            : "rounded-r-md border-l-2 border-l-black/70"
                        }`}
                      >
                        {edge === "start" ? <IconChevronLeft size={11} /> : <IconChevronRight size={11} />}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="flex">
            {/* piano keys: all pointer handling lives on this column, not
                on the individual keys, so a drag can never retrigger a
                key. One finger: hold = audition, drag past 8px = silent
                scroll. Two fingers: pinch (vertical = row-height zoom,
                pitch-anchored) or pan — same state machine as the grid.
                LAYERING RULE: this column is opaque and z-10; EVERY
                grid child (notes, strokes, text memos, menus, tips)
                stays below z-10, so when the roll is scrolled
                horizontally the memo layer slides UNDER the keys and
                is clipped there — memos can never paint over the
                piano. The ruler (z-20) in turn stays above the keys
                where the two sticky axes cross. */}
            <div
              className="sticky left-0 z-10 shrink-0 touch-none bg-[#0b0e13]"
              style={{ width: KEY_W }}
              onPointerDown={(e) => {
                const el = e.currentTarget as HTMLElement;
                if (!registerRollPointer(e, el)) return;
                completedTapRef.current = null;
                // single finger: audition the key under the finger
                const rect = el.getBoundingClientRect();
                const idx = clamp(Math.floor((e.clientY - rect.top) / rowH), 0, ROWS - 1);
                keyDragRef.current = { x: e.clientX, y: e.clientY, st: scrollRef.current?.scrollTop ?? 0, scrolling: false };
                startPreview(TOP_MIDI - idx, 0);
              }}
              onPointerMove={(e) => {
                if (!trackRollPointer(e)) return;
                const kd = keyDragRef.current;
                if (!kd) return;
                const dy = e.clientY - kd.y;
                if (!kd.scrolling && Math.hypot(e.clientX - kd.x, dy) > 8) {
                  // recognised as a scroll drag: silence the keys for the
                  // rest of this drag — cut the note that just started
                  // and never start another one while crossing keys
                  kd.scrolling = true;
                  stopPreview();
                }
                if (kd.scrolling && scrollRef.current) {
                  scrollRef.current.scrollTop = kd.st - dy;
                }
              }}
              onPointerUp={(e) => endKeyPointer(e.pointerId)}
              onPointerCancel={(e) => endKeyPointer(e.pointerId)}
              onLostPointerCapture={(e) => endKeyPointer(e.pointerId)}
            >
              {Array.from({ length: ROWS }, (_, i) => {
                const midi = TOP_MIDI - i;
                const black = isBlack(midi);
                return (
                  <button
                    key={midi}
                    type="button"
                    tabIndex={-1}
                    aria-label={`鍵盤 ${noteName(midi)}(タップで試聴、ドラッグで無音スクロール)`}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`flex w-full touch-none items-center justify-end border-b border-r pr-1.5 font-mono text-[10px] ${
                      black ? "border-[#0b0e13] bg-[#23262b] text-[#9aa4b0]" : "border-[#c9ced6] bg-[#e8eaed] text-[#333]"
                    } ${midi % 12 === 0 ? "font-bold" : ""}`}
                    style={{ height: rowH, minHeight: rowH, fontSize: Math.min(10, rowH * 0.8), lineHeight: `${rowH}px`, overflow: "hidden" }}
                  >
                    {midi % 12 === 0 || rowH >= 26 ? noteName(midi) : ""}
                  </button>
                );
              })}
            </div>

            {/* grid */}
            <div
              ref={gridRef}
              role="application"
              aria-label="ピアノロール グリッド"
              tabIndex={0}
              className="relative shrink-0 touch-none select-none overflow-hidden outline-none"
              style={{
                width: gridW,
                height: gridH,
                background: "#12161d",
                // Line hierarchy by weight AND strength:
                // bar (2px, strongest) > beat (1px) > 16th subdivision.
                backgroundImage: [
                  `linear-gradient(to right, rgba(230,237,243,0.30) 2px, transparent 2px)`,
                  `linear-gradient(to right, rgba(230,237,243,0.15) 1px, transparent 1px)`,
                  `linear-gradient(to right, rgba(230,237,243,0.055) 1px, transparent 1px)`,
                  `linear-gradient(to bottom, rgba(230,237,243,0.05) 1px, transparent 1px)`,
                ].join(","),
                backgroundSize: `${cellW * STEPS_PER_BEAT * BEATS_PER_BAR}px ${rowH}px, ${cellW * STEPS_PER_BEAT}px ${rowH}px, ${cellW}px ${rowH}px, ${cellW}px ${rowH}px`,
                cursor: tool === "pen" ? "crosshair" : tool === "text" ? "text" : tool === "hand" ? "grab" : tool === "select" ? "crosshair" : "pointer",
              }}
              onPointerDown={onGridDown}
              onPointerMove={onGridMove}
              onPointerUp={onGridUp}
              onPointerCancel={onGridUp}
              onLostPointerCapture={onGridUp}
              onContextMenu={(e) => e.preventDefault()}
            >
              {/* row shading, matching the keyboard: white-key rows are
                  the LIGHTER rows, black-key rows are darker. C rows get
                  a stronger top border (octave boundary) and a left-edge
                  marker so octaves are identifiable without colour. */}
              {Array.from({ length: ROWS }, (_, i) => {
                const midi = TOP_MIDI - i;
                const black = isBlack(midi);
                const isC = midi % 12 === 0;
                return (
                  <div
                    key={midi}
                    className="pointer-events-none absolute left-0 w-full"
                    style={{
                      top: i * rowH,
                      height: rowH,
                      background: black ? "rgba(0,0,0,0.38)" : "rgba(255,255,255,0.055)",
                      borderTop: isC ? "1px solid rgba(230,237,243,0.30)" : undefined,
                      borderLeft: isC ? "3px solid rgba(182,240,156,0.55)" : undefined,
                    }}
                  />
                );
              })}

              {/* loop range band */}
              {loopRange && (
                <div
                  className="pointer-events-none absolute top-0 h-full border-x border-[#5eead4]/50 bg-[#5eead4]/10"
                  style={{ left: loopRange.start * cellW, width: Math.max(2, (loopRange.end - loopRange.start) * cellW) }}
                />
              )}

              {/* handwriting strokes */}
              {showMemos && (
              <svg
                className="pointer-events-none absolute inset-0"
                width={gridW}
                height={gridH}
                viewBox={`0 0 ${gridW} ${gridH}`}
                aria-hidden="true"
              >
                {project.strokes.map((s) => (
                  <polyline
                    key={s.id}
                    points={strokePoints.get(s.id)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={s.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.9}
                  />
                ))}
                {currentStroke && (
                  <polyline
                    points={strokeToPoints(currentStroke)}
                    fill="none"
                    stroke={currentStroke.color}
                    strokeWidth={currentStroke.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.9}
                  />
                )}
              </svg>
              )}

              {/* notes */}
              {project.notes.map((n) => {
                const shown = visibleDuration(n);
                const sel = selectedSet.has(n.id) || liveSet.has(n.id);
                const scrubbing = scrubSet.has(n.id);
                const sounding =
                  playing && playStep >= n.start && playStep < n.start + n.duration;
                return (
                  <div
                    key={n.id}
                    data-note-id={n.id}
                    role="button"
                    aria-label={`${noteName(n.midi)} ${n.cents}セント 開始${fmtBeats(n.start)}拍 長さ${fmtBeats(n.duration)}拍`}
                    aria-pressed={sel}
                    tabIndex={primaryId === n.id || (!primaryId && project.notes[0]?.id === n.id) ? 0 : -1}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setSelectedIds([n.id]); setPrimaryId(n.id); setSelectedTextId(null); setSheetDismissedFor(null); }
                      else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) {
                        e.preventDefault(); e.stopPropagation();
                        const d = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
                        const sorted = [...project.notes].sort((a,b) => e.key === "ArrowUp" || e.key === "ArrowDown" ? b.midi-a.midi || a.start-b.start : a.start-b.start || b.midi-a.midi);
                        const next = sorted[sorted.findIndex(x=>x.id===n.id)+d];
                        if (next) { setSelectedIds([next.id]); setPrimaryId(next.id); Array.from(gridRef.current?.querySelectorAll<HTMLElement>("[data-note-id]") ?? []).find(x=>x.dataset.noteId===next.id)?.focus(); }
                      }
                    }}
                    className="absolute rounded-[4px] border"
                    style={{
                      left: n.start * cellW + Math.min(1, cellW / 4),
                      top: (TOP_MIDI - n.midi) * rowH + Math.min(1.5, rowH / 4),
                      width: Math.max(1, shown * cellW - Math.min(2, shown * cellW / 2)),
                      height: Math.max(1, rowH - Math.min(3, rowH / 2)),
                      // The note wears its cents colour (same shared
                      // CENT_DEFS the preset buttons use; 0¢ = the
                      // standard #b6f09c). Selection no longer recolours
                      // the fill — it is the thick border + outer ring
                      // below, so state never hides the cents colour.
                      background: centColor(n.cents),
                      borderColor: sel ? "#e07b00" : "rgba(0,0,0,0.35)",
                      borderWidth: Math.min(sel ? 2 : 1, rowH / 4, Math.max(0.25, shown * cellW / 4)),
                      // State is never colour-only: selection = thick
                      // border + outer ring, sounding (playback) = white
                      // ring + brightness, scrub-audition = teal ring.
                      boxShadow: sel
                        ? "0 0 0 2px rgba(255,180,84,0.55)"
                        : sounding
                          ? "0 0 0 2px #ffffff"
                          : scrubbing
                            ? "0 0 0 2px #5eead4"
                            : undefined,
                      filter: sounding ? "brightness(1.2)" : undefined,
                      zIndex: sel || sounding || scrubbing ? 5 : undefined,
                    }}
                  >
                    {showLabels &&
                      (() => {
                        // The label is NEVER dropped at small zooms:
                        // shrink the font with the row height / note
                        // width first (11px → 6px), then shorten the
                        // text in stages (full → name → pitch class),
                        // and let any remainder overflow the note box
                        // rather than vanish. Only the user's own
                        // labels OFF toggle hides it.
                        const name = noteName(n.midi);
                        const centsTxt =
                          n.cents !== 0 ? ` ${n.cents > 0 ? "+" : ""}${n.cents}¢` : "";
                        const w = Math.max(1, shown * cellW - Math.min(2, shown * cellW / 2));
                        let fs = clamp(Math.floor((rowH - Math.min(3, rowH / 2)) * 0.85), 6, 11);
                        const fits = (t: string, s: number) => t.length * s * 0.62 <= w - 2;
                        const full = name + centsTxt;
                        while (fs > 6 && !fits(full, fs)) fs -= 1;
                        let txt = full;
                        if (!fits(txt, fs)) txt = name;
                        if (!fits(txt, fs)) txt = name.replace(/-?\d+$/, "");
                        return (
                          <span
                            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap px-[2px] font-mono font-bold text-black/80"
                            style={{
                              fontSize: fs,
                              lineHeight: `${Math.max(rowH - Math.min(3, rowH / 2), fs)}px`,
                              textShadow: "0 0 2px rgba(255,255,255,0.35)",
                            }}
                          >
                            {txt}
                          </span>
                        );
                      })()}
                  </div>
                );
              })}

              {/* drag readout: pitch + cents (move) or length (resize) at
                  the current drag position */}
              {dragTip && (
                <div
                  className="pointer-events-none absolute z-[9] rounded-md bg-black/85 px-2 py-0.5 font-mono text-xs font-bold text-[#ffb454]"
                  style={{
                    left: Math.max(0, dragTip.x),
                    top: dragTip.y < 28 ? dragTip.y + rowH + 4 : dragTip.y - 24,
                  }}
                >
                  {dragTip.text}
                </div>
              )}

              {/* range selection rectangle */}
              {selRect && (
                <div
                  className="pointer-events-none absolute z-[7] border border-[#5eead4] bg-[#5eead4]/15"
                  style={{
                    left: Math.min(selRect.x0, selRect.x1),
                    top: Math.min(selRect.y0, selRect.y1),
                    width: Math.abs(selRect.x1 - selRect.x0),
                    height: Math.abs(selRect.y1 - selRect.y0),
                  }}
                />
              )}

              {/* double-tap note menu */}
              {menuNote && (
                <div
                  role="menu"
                  aria-label={`ノートメニュー ${noteName(menuNote.midi)}`}
                  className="absolute z-[9] w-52 rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-2 shadow-xl"
                  style={{
                    left: clamp(menuNote.start * cellW, 0, Math.max(0, gridW - 216)),
                    top:
                      (TOP_MIDI - menuNote.midi) * rowH + rowH + 100 < gridH
                        ? (TOP_MIDI - menuNote.midi) * rowH + rowH + 4
                        : Math.max(0, (TOP_MIDI - menuNote.midi) * rowH - 100),
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-[#ffb454]">
                      {noteName(menuNote.midi)}
                      {menuNote.cents !== 0 && (
                        <span className="ml-1 text-xs">{menuNote.cents > 0 ? `+${menuNote.cents}` : menuNote.cents}¢</span>
                      )}
                    </span>
                    <button
                      type="button"
                      aria-label="メニューを閉じる"
                      onClick={() => setNoteMenuId(null)}
                      className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--surface)] text-[var(--dim)]"
                    >
                      <IconX size={13} />
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      aria-label="このノートをコピー"
                      onClick={() => { copyNotes([menuNote.id]); setNoteMenuId(null); }}
                      className="flex-1 rounded-md bg-[var(--surface)] px-2 py-1.5 text-xs"
                    >
                      コピー
                    </button>
                    <button
                      type="button"
                      aria-label="このノートを複製"
                      onClick={() => {
                        placeCopies([menuNote], menuNote.start + menuNote.duration);
                        setNoteMenuId(null);
                      }}
                      className="flex-1 rounded-md bg-[var(--surface)] px-2 py-1.5 text-xs"
                    >
                      複製
                    </button>
                    <button
                      type="button"
                      aria-label="このノートを削除"
                      onClick={() => deleteNote(menuNote.id)}
                      className="flex-1 rounded-md bg-red-500/20 px-2 py-1.5 text-xs text-red-300"
                    >
                      削除
                    </button>
                  </div>
                  <button type="button" aria-label="このノートのセント調整を開く" onClick={() => { setSelectedIds([menuNote.id]); setPrimaryId(menuNote.id); setSheetDismissedFor(null); setNoteMenuId(null); }} className="mt-1.5 w-full rounded-md bg-[var(--surface)] px-2 py-1.5 text-xs">セント調整</button>
                </div>
              )}

              {/* text memos */}
              {showMemos && project.texts.map((t) => {
                const left = Math.max(0, t.x * STEPS_PER_BEAT * cellW);
                const top = (TOP_MIDI + 1 - t.y) * rowH;
                if (editingTextId === t.id) {
                  return (
                    <input
                      key={t.id}
                      aria-label="テキストメモ編集"
                      autoFocus
                      value={t.text}
                      placeholder="メモを入力"
                      onChange={(e) => updateText(t.id, { text: e.target.value })}
                      onFocus={() => beginEdit("text")}
                      onBlur={() => { finishEdit("text"); setEditingTextId(null); }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute z-[8] w-44 rounded-md border border-white/50 bg-black/85 px-2 py-1 text-sm text-white"
                      style={{ left, top: top - 14 }}
                    />
                  );
                }
                const isSelText = t.id === selectedTextId;
                return (
                  <div
                    key={t.id}
                    role="button"
                    aria-label={`テキストメモ: ${t.text || "メモ"}`}
                    className="absolute z-[6] max-w-[220px] whitespace-pre-wrap break-words font-bold"
                    style={{
                      left,
                      top: top - t.size * 0.6,
                      color: t.color,
                      fontSize: t.size,
                      opacity: t.text ? 1 : 0.55,
                      textShadow: "0 1px 3px rgba(0,0,0,0.9)",
                      background: isSelText ? "rgba(255,255,255,0.14)" : undefined,
                      borderRadius: 4,
                      padding: isSelText ? "0 3px" : undefined,
                      cursor: tool === "text" ? "move" : "default",
                      pointerEvents: tool === "text" ? "auto" : "none",
                    }}
                    onPointerDown={(e) => {
                      if (tool !== "text") return;
                      e.stopPropagation();
                      const grid = gridRef.current;
                      if (!grid || !registerRollPointer(e, grid)) return;
                      lastPointerRef.current = { x: e.clientX, y: e.clientY };
                      completedTapRef.current = null;
                      takeDragSnapshot();
                      setSelectedTextId(t.id);
                      setSelectedIds([]);
                      setPrimaryId(null);
                      const rect = gridRef.current?.getBoundingClientRect();
                      if (!rect) return;
                      const beats = (e.clientX - rect.left) / cellW / STEPS_PER_BEAT;
                      const pitchFloat = TOP_MIDI + 1 - (e.clientY - rect.top) / rowH;
                      dragRef.current = { kind: "textmove", id: t.id, offX: beats - t.x, offY: pitchFloat - t.y };
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setTool("text");
                      setSelectedTextId(t.id);
                      setEditingTextId(t.id);
                    }}
                  >
                    {t.text || "メモ"}
                  </div>
                );
              })}

              {/* playhead */}
              {(playing || playStep > 0) && (
                <div
                  className="pointer-events-none absolute top-0 z-[4] h-full w-[2px] bg-[#ffb454]"
                  style={{ left: playStep * cellW - 1 }}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Pen colour palette: its own floating panel over the roll's
          top-right, shown ONLY while the pen tool is active (it left
          the toolbar). The palette button minimises it to just that
          button; tapping again expands it. Expanded it stays a small
          patch in the corner — five swatches in one row — and never
          covers the working area. The current colour is marked by a
          thick white ring + slight enlargement, not colour alone.
          The minimised state persists with the view state. */}
      {tool === "pen" && (
        <div
          role="group"
          aria-label="ペンの色"
          className="absolute right-2 z-30 flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)]/95 p-1 shadow-xl"
          style={{ top: RULER_H + 6 }}
        >
          <button
            type="button"
            title={paletteMin ? "色パレットを開く" : "色パレットを最小化"}
            aria-label={paletteMin ? "色パレットを開く" : "色パレットを最小化"}
            aria-expanded={!paletteMin}
            {...tipProps("palette", "色パレット(タップで開く/畳む)")}
            onClick={() => {
              if (tipClickGuard("palette")) return;
              setPaletteMin((v) => !v);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface2)] text-[var(--text)]"
          >
            <IconPalette size={18} />
          </button>
          {!paletteMin &&
            MEMO_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`ペンの色 ${c}`}
                aria-pressed={memoColor === c}
                onClick={() => setMemoColor(c)}
                className={`rounded-full ${
                  memoColor === c
                    ? "h-7 w-7 shadow-[0_0_0_2px_var(--surface),0_0_0_4px_#ffffff]"
                    : "h-6 w-6 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)]"
                }`}
                style={{ background: c }}
              />
            ))}
        </div>
      )}
      </div>

      {/* cents bar: a thin TWO-ROW overlay shown only while a note is
          selected (~73px ≈ 9% of a phone screen). The height never
          grows — the preset list is an overlay, and inline editing
          reuses the display's own slot.
          Row 1 = the display IS the editor: pitch name + the cents
          value itself (tap it and it becomes a numeric input in the
          same place; that inline input is the only numeric cents
          field) + frequency small beside the pitch, then the freed
          space holds transpose / nudge / delete icons (icons only).
          Row 2 = ONE button showing the current cents (tinted with
          the current cents colour). Pressing it opens the 2×5 preset
          grid upward as an overlay; keep holding and drag to
          highlight a preset (audition follows), release to commit
          once. A plain tap, or releasing outside the grid, changes
          nothing. */}
      {selectedNote && sheetDismissedFor !== selectedNote.id && (
        <div
          role="dialog"
          aria-label={`セント調整 ${noteName(selectedNote.midi)}`}
          className="relative z-40 shrink-0 border-t border-[#ffb454]/40 bg-[#1d1a12] px-1 pt-1 pb-safe shadow-2xl"
        >
          <div className="flex h-8 min-w-0 items-center gap-px">
            <span className="shrink-0 font-mono text-[10px] font-bold text-[#ffb454]">
              {noteName(selectedNote.midi)}
            </span>
            {centEditingId === selectedNote.id ? (
              <input
                aria-label="セント調整 (¢)"
                type="number"
                inputMode="numeric"
                min={-100}
                max={100}
                step={1}
                autoFocus
                value={centDraft}
                onChange={(e) => setCentDraft(e.target.value)}
                onBlur={commitCentDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                  if (e.key === "Escape") { centCancelRef.current = true; e.stopPropagation(); e.currentTarget.blur(); }
                }}
                onFocus={(e) => e.target.select()}
                className="w-10 min-w-0 shrink-0 rounded-md bg-[var(--surface2)] px-0.5 py-0.5 text-center font-mono text-[10px] text-[var(--text)]"
              />
            ) : (
              <button
                type="button"
                aria-label={`セント ${selectedNote.cents > 0 ? `+${selectedNote.cents}` : selectedNote.cents}¢(タップでその場で編集)`}
                onClick={() => { centCancelRef.current = false; setCentDraft(String(selectedNote.cents)); setCentEditingId(selectedNote.id); }}
                className="shrink-0 rounded-md px-0.5 py-0.5 font-mono text-[10px] font-bold text-[#ffb454] underline decoration-dotted underline-offset-4"
              >
                {selectedNote.cents > 0 ? `+${selectedNote.cents}` : selectedNote.cents}¢
              </button>
            )}
            <span className="shrink-0 font-mono text-[10px] text-[var(--dim)]" aria-label={`周波数 ${freqOf(selectedNote.midi, selectedNote.cents).toFixed(1)}ヘルツ`}>
              {Math.round(freqOf(selectedNote.midi, selectedNote.cents))}Hz
            </span>
            {selectedIds.length > 1 && (
              <span className="hidden shrink-0 text-[10px] text-[var(--dim)] min-[420px]:inline">{selectedIds.length}件</span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-px" role="group" aria-label={`選択ノート${selectedIds.length}件の移調と移動`}>
              <button type="button" aria-label="選択ノートを1オクターブ下げる" {...tipProps("tr-12", "移調: 1オクターブ下げる")} onClick={() => { if (tipClickGuard("tr-12")) return; transposeSelected(-12); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronsDown size={15} /></button>
              <button type="button" aria-label="選択ノートを半音下げる" {...tipProps("tr-1", "移調: 半音下げる")} onClick={() => { if (tipClickGuard("tr-1")) return; transposeSelected(-1); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronDown size={15} /></button>
              <button type="button" aria-label="選択ノートを半音上げる" {...tipProps("tr1", "移調: 半音上げる")} onClick={() => { if (tipClickGuard("tr1")) return; transposeSelected(1); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronUp size={15} /></button>
              <button type="button" aria-label="選択ノートを1オクターブ上げる" {...tipProps("tr12", "移調: 1オクターブ上げる")} onClick={() => { if (tipClickGuard("tr12")) return; transposeSelected(12); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronsUp size={15} /></button>
              <button type="button" aria-label="選択ノートを左へ移動" {...tipProps("nv-1", "移動: 左へ(グリッド1つ分)")} onClick={() => { if (tipClickGuard("nv-1")) return; nudgeSelected(-1); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronLeft size={15} /></button>
              <button type="button" aria-label="選択ノートを右へ移動" {...tipProps("nv1", "移動: 右へ(グリッド1つ分)")} onClick={() => { if (tipClickGuard("nv1")) return; nudgeSelected(1); }} className="flex h-8 w-6 items-center justify-center rounded-md bg-[var(--surface2)] text-xs text-[var(--text)]"><IconChevronRight size={15} /></button>
            </span>
            <button
              type="button"
              aria-label="選択ノートを削除"
              {...tipProps("del-note", "選択ノートを削除")}
              onClick={() => {
                if (tipClickGuard("del-note")) return;
                deleteSelected();
              }}
              className="flex h-8 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--surface2)] text-sm"
            >
              <IconTrash size={16} />
            </button>
            <button
              type="button"
              aria-label="セント調整を閉じる"
              {...tipProps("close-cents", "セント調整を閉じる(選択は残ります)")}
              onClick={() => {
                if (tipClickGuard("close-cents")) return;
                setSheetDismissedFor(selectedNote.id);
              }}
              className="flex h-8 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--surface2)] text-sm text-[var(--text)]"
            >
              <IconX size={16} />
            </button>
          </div>
          <div className="relative flex h-9 items-center">
            <button
              ref={centBtnRef}
              type="button"
              aria-label={`セントプリセット 現在${selectedNote.cents > 0 ? `+${selectedNote.cents}` : selectedNote.cents}¢(押しっぱなしでドラッグして選択)`}
              aria-expanded={centPopOpen}
              onPointerDown={centPressStart}
              onPointerMove={centPressMove}
              onPointerUp={centPressEnd}
              onPointerCancel={centPressEnd}
              onLostPointerCapture={centPressEnd}
              onClick={(e) => {
                // A pointer press-drag already opened/closed the list
                // via the gesture handlers; the click that follows it
                // must not reopen it. A click with no gesture (keyboard)
                // toggles the clickable list instead.
                if (e.detail !== 0 && Date.now() - centSuppressClickRef.current < 600) {
                  centSuppressClickRef.current = 0;
                  return;
                }
                if (centPopClick) { setCentPopOpen(false); setCentPopClick(false); }
                else { setCentPopOpen(true); setCentPopClick(true); updateCentHi(null); }
              }}
              style={{ background: centColor(selectedNote.cents) }}
              className="flex h-8 touch-none items-center rounded-lg px-3 font-mono text-sm font-bold text-black"
            >
              ¢ {selectedNote.cents > 0 ? `+${selectedNote.cents}` : selectedNote.cents}
            </button>
            {centPopOpen && (
              <div
                ref={centPopRef}
                role="listbox"
                aria-label="セントプリセット一覧"
                onKeyDown={(e) => listKeys(e, 2)}
                className="absolute bottom-full left-0 z-50 mb-1 w-48 rounded-xl border border-[#ffb454]/40 bg-[#1d1a12] p-1 shadow-2xl"
              >
                {/* 2 columns × 5 rows: left = positives descending,
                    right = 0 / negatives descending. Each cell wears
                    its own pastel colour from CENT_DEFS — the same
                    colour a note takes when the preset is applied.
                    Press-drag highlight is ring + bold + size, not
                    colour alone. */}
                <div className="grid grid-cols-2 gap-1">
                  {CENT_GRID_ROWS.flat().map((d) => {
                    const c = d.v;
                    const isHi = centHi === c;
                    const isCur = selectedNote.cents === c;
                    return (
                      <button
                        type="button"
                        key={c}
                        data-cent={c}
                        role="option"
                        tabIndex={centPopClick ? 0 : -1}
                        aria-selected={isCur}
                        onClick={() => {
                          if (!centPopClick) return;
                          applyCents(c);
                          setCentPopOpen(false);
                          setCentPopClick(false);
                          centBtnRef.current?.focus();
                        }}
                        style={{ background: d.bg }}
                        className={`flex h-10 items-center justify-center rounded-lg font-mono text-black ${
                          isHi
                            ? "text-base font-bold shadow-[inset_0_0_0_3px_rgba(0,0,0,0.85)]"
                            : isCur
                              ? "text-sm font-bold shadow-[inset_0_0_0_2px_rgba(0,0,0,0.55)]"
                              : "text-sm"
                        }`}
                      >
                        {c > 0 ? `+${c}` : c}¢
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* reopen chip while a note is selected but the sheet is dismissed */}
      {selectedNote && sheetDismissedFor === selectedNote.id && (
        <button
          type="button"
          aria-label="セント調整を開く"
          onClick={() => setSheetDismissedFor(null)}
          className="fixed bottom-3 right-3 z-40 rounded-full border border-[#ffb454]/50 bg-[#1d1a12] px-4 py-2.5 font-mono text-sm font-bold text-[#ffb454] shadow-xl pb-safe"
        >
          ¢ セント調整 {noteName(selectedNote.midi)}
          {selectedNote.cents !== 0 ? ` ${selectedNote.cents > 0 ? "+" : ""}${selectedNote.cents}¢` : ""}
        </button>
      )}

      {/* text memo bottom sheet: only while a memo is selected */}
      {!selectedNote && selectedText && (
        <div
          role="dialog"
          aria-label="テキストメモ編集"
          className="fixed inset-x-0 bottom-0 z-40 max-h-[40dvh] overflow-y-auto border-t border-[#ff7eb6]/40 bg-[#1d1219] px-3 pt-2 pb-safe shadow-2xl"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2">
            <span className="text-sm font-bold" style={{ color: selectedText.color }}>テキストメモ</span>
            {editingTextId !== selectedText.id && <input
              aria-label="テキストメモ内容"
              type="text"
              value={selectedText.text}
              onFocus={() => beginEdit("text")}
              onBlur={() => finishEdit("text")}
              placeholder="メモの文字を入力"
              onChange={(e) => updateText(selectedText.id, { text: e.target.value })}
              className="min-w-44 flex-1 rounded-md bg-[var(--surface2)] px-2 py-2 text-[var(--text)]"
            />}
            <button
              type="button"
              aria-label="メモ編集を閉じる"
              onClick={() => setSelectedTextId(null)}
              className="flex items-center gap-1 rounded-md bg-[var(--surface2)] px-2.5 py-1.5 text-xs text-[var(--text)]"
            >
              <IconX size={13} /> 閉じる
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2">
            <span className="flex items-center gap-1.5" role="group" aria-label="選択メモの色">
              {MEMO_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`選択メモの色 ${c}`}
                  aria-pressed={selectedText.color === c}
                  onClick={() => { updateText(selectedText.id, { color: c }); setMemoColor(c); }}
                  className={`h-8 w-8 rounded-full border-2 ${selectedText.color === c ? "border-white" : "border-transparent"}`}
                  style={{ background: c }}
                />
              ))}
            </span>
            <span className="flex items-center gap-1 text-sm" role="group" aria-label="メモ文字サイズ">
              <span className="text-[var(--dim)]">サイズ</span>
              <button type="button" aria-label="メモ文字サイズ縮小" onClick={() => updateText(selectedText.id, { size: clamp(selectedText.size - 2, 10, 40) })} className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"><IconMinus size={14} /></button>
              <span className="w-8 text-center font-mono">{selectedText.size}</span>
              <button type="button" aria-label="メモ文字サイズ拡大" onClick={() => updateText(selectedText.id, { size: clamp(selectedText.size + 2, 10, 40) })} className="flex items-center justify-center rounded-md bg-[var(--surface2)] px-2.5 py-1.5"><IconPlus size={14} /></button>
            </span>
            <button
              type="button"
              aria-label="選択メモを削除"
              onClick={() => deleteText(selectedText.id)}
              className="rounded-lg bg-red-500/20 px-3 py-2 text-sm text-red-300"
            >
              削除
            </button>
          </div>
        </div>
      )}

      {/* magnet (quantize) list: fixed overlay anchored at the magnet
          button. One column (12 FL-labelled items). During a
          press-and-drag the item under the finger is highlighted
          (ring + bold, not colour alone); in click mode the items
          are directly clickable. (none) shows the magnet-off state. */}
      {magnetPopOpen && magnetAnchor && (
        <div
          ref={magnetPopRef}
          role="listbox"
          aria-label="クオンタイズ一覧(FL Studio表記)"
          onKeyDown={(e) => listKeys(e, 1)}
          className="fixed z-[65] w-44 rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-1 shadow-2xl"
          style={{ left: magnetAnchor.left, top: magnetAnchor.top }}
        >
          {SNAP_ITEMS.map((it, i) => {
            const isHi = magnetHi === i;
            const isCur = snapIdx === i;
            return (
              <button
                type="button"
                key={it.label}
                data-snap={i}
                role="option"
                tabIndex={magnetPopClick ? 0 : -1}
                aria-selected={isCur}
                onClick={() => {
                  if (!magnetPopClick) return;
                  applySnapItem(i);
                  setMagnetPopOpen(false);
                  setMagnetPopClick(false);
                  magnetBtnRef.current?.focus();
                }}
                className={`flex h-9 w-full items-center justify-between rounded-lg px-2.5 font-mono text-[13px] text-[var(--text)] ${
                  isHi
                    ? "bg-[#5eead4] font-bold text-black"
                    : isCur
                      ? "shadow-[inset_0_0_0_2px_rgba(94,234,212,0.7)]"
                      : ""
                }`}
              >
                <span>{it.label}</span>
                {isCur && <IconCheck size={12} />}
              </button>
            );
          })}
        </div>
      )}

      {/* long-press tooltip: one small floating label near the held
          button; rendered only while a still press is held */}
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[70] max-w-52 rounded-lg border border-[var(--border)] bg-black/90 px-2.5 py-1.5 text-center text-xs font-bold leading-snug text-white shadow-xl"
          style={{
            left: tip.left,
            top: tip.top,
            transform: `translateX(-50%) ${tip.above ? "translateY(-100%)" : ""}`,
          }}
        >
          {tip.text}
        </div>
      )}

      {/* help modal: all explanations live here, shown only on demand */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center"
          onPointerDown={(e) => { if (e.target === e.currentTarget) setHelpOpen(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="操作説明"
            onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); helpCloseRef.current?.focus(); } }}
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-4 pb-safe shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">操作説明</h2>
              <button
                type="button"
                aria-label="ヘルプを閉じる"
                ref={helpCloseRef}
                onClick={() => setHelpOpen(false)}
                className="flex items-center gap-1 rounded-md bg-[var(--surface2)] px-3 py-1.5 text-sm text-[var(--text)]"
              >
                <IconX size={14} /> 閉じる
              </button>
            </div>

            <h3 className="mt-4 text-sm font-bold text-[#b6f09c]">ノート</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>音域は C-1〜B8(10オクターブ)です。開いた時は中央C(C4)付近が表示されます。</li>
              <li>ノートツール: タップでノート追加。ドラッグで移動、右端ドラッグで長さ変更。ノートをダブルタップするとメニュー(コピー / 複製 / 削除 / セント)が開きます。</li>
              <li>選択ツール(マウスポインタのアイコン): シングルタップは選択 / 選択解除、ドラッグで範囲選択です。何もない所をダブルタップするとその位置にノートを置き、既にあるノートをダブルタップするとそのノートを消去します。</li>
              <li>長押ししてからドラッグすると範囲選択。一括移動やコピー・切り取り・貼り付けができます。</li>
              <li>試聴音は押している間だけ鳴り、ドラッグ中は今のピッチ+セントに追従します。離すとすぐ止まります(固定長ではありません)。</li>
            </ul>

            <h3 className="mt-4 text-sm font-bold text-[#b6f09c]">スクロール / ズーム</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>2本指ピンチで拡大・縮小できます。ピンチの初めに溜まった動きの横成分と縦成分の比でモードが決まり、そのピンチの間は固定されます: 横が縦の約2倍以上なら横だけ、縦が横の約2倍以上なら縦だけ、同程度(斜めピンチ)なら両軸ともそれぞれの変化率で拡縮します。単軸モードでは他方の縮尺は一切変わりません。判定が付くまではズームは始まりません。中点の移動はスクロール(パン)で、ピンチの中心にある拍・音高は指の下に留まります。ページ全体が拡大されることもありません。</li>
              <li>2本指ドラッグ(間隔ほぼ一定)でロールを縦横にスクロールできます(上下も含みます)。</li>
              <li>手ツールを選ぶと1本指ドラッグでも画面移動できます。選択ツール(マウスポインタ)はドラッグで即範囲選択です。</li>
              <li>鍵盤の上を上下にドラッグしても音域を移動できます(ドラッグ中は鍵の音は鳴りません。鳴るのはタップ/長押しの時だけです)。鍵盤の上での2本指ピンチもグリッドと同じ3モード判定です(縦ピンチなら行の高さ、斜めなら両軸)。マウスホイールでも縦スクロール、Shift+ホイールで横スクロール。</li>
              <li>ノートの配置・移動中に画面の端へ寄せると自動でスクロールし、低音・高音の端まで置けます。</li>
              <li>ズームは右上のメニュー内(横 / 縦・全体表示・リセット)。Ctrl+ホイールでも横ズームできます。ルーラーをダブルタップしても全体表示になります。スクロール位置とズームは保持されます。</li>
            </ul>

            <h3 className="mt-4 text-sm font-bold text-[#5eead4]">編集の補助</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>磁石アイコンがクオンタイズです。押しっぱなしにすると FL Studio 表記のリスト((none) / Step / 1/6 step / 1/4 step / 1/3 step / 1/2 step / 1/6 beat / 1/4 beat / 1/3 beat / 1/2 beat / Beat / Bar)が出るので、そのまま指を滑らせて間隔に合わせ、離すと確定します。選んだ時点で選択中のノートもその間隔へ吸着し直し、以降の配置・移動も吸着します。(none)を選ぶと磁石オフ=吸着なしになります。タップだけで何も選ばなければ現状のままです。磁石の横に現在の間隔が小さく表示されます。</li>
              <li>アイコンだけの項目は、動かさず長押し(約0.5秒)すると名前と説明がツールチップで出ます。離すと消え、その押下ではボタンの動作はしません(磁石とセントの押しっぱドラッグ選択はリストが優先されます)。</li>
              <li>照準アイコンで再生追従の ON/OFF。ON の間、再生ヘッドが画面内に収まるよう自動でスクロールします。</li>
              <li>ループ範囲はルーラー両端のハンドル(取っ手)をドラッグして調整します。ルーラーのドラッグ自体はシーク専用で、ループに化けることはありません。新規作成は右上メニューの「ループ範囲を作成」から。開始/終了はメニューの −/＋ ボタンや、ハンドル選択中の矢印キーでも変えられます。</li>
              <li>右上メニューから MIDI書き出しができます。個別セントはMPE参考の複数チャンネルとピッチベンド(±200¢を指定)で保持します。対応音源で読み込んでください。15チャンネルで音高を保持できない重なりは書き出し時に通知します。</li>
            </ul>

            <h3 className="mt-4 text-sm font-bold text-[#ffb454]">セント(微分音)</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>ノートを選ぶと画面下に薄いバー(2行だけ)が出ます(±100¢、+50¢ = 四分音)。上の段のセント表示自体が編集欄で、タップするとその場で数値を書き換えられます。周波数は音高の横に小さく表示され、移調・移動・削除も上の段の矢印/ゴミ箱アイコンです。</li>
              <li>下の段の「¢」ボタンは押しっぱなしにすると上にプリセットが2列×5行のグリッドで出ます(左列が+側、右列が0と−側)。そのまま指を滑らせて値に合わせ、離すと確定します(途中でグリッドの外へ出して離せば変更されません)。閉じても選択は残り、右下の「¢ セント調整」から再び開けます。</li>
              <li>プリセットごとに薄い色が付いていて(−側は青寄り、+側は黄〜橙寄り、0は通常の緑)、そのプリセットを付けたノートも同じ色になります。数値を直接入力した場合は一番近いプリセットの色になります。</li>
              <li>複数選択中はセントが全件に適用されます。</li>
            </ul>

            <h3 className="mt-4 text-sm font-bold text-[#ff7eb6]">メモ</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>ペン: ロール上をなぞって手書きメモ。ペンの色はロール右上のパレットパネルで選びます。パレットのボタンを押すと色スウォッチだけに畳めます(状態は保持されます)。テキスト: タップした場所に文字メモを置き、下のシートで入力。ダブルタップでもその場で編集できます。</li>
              <li>メモはロール上に重ねる記録用で、再生には影響しません。ツールバーのメモアイコン(ノート+ペン)で表示 / 非表示を切り替えます(OFF の時はアイコンに斜線が入ります)。メモはグリッドの中だけに描かれ、横にスクロールしても左の鍵盤列の下に隠れるので、鍵盤に被ることはありません。</li>
            </ul>

            <h3 className="mt-4 text-sm font-bold text-[#5eead4]">再生 / その他</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
              <li>シークはルーラー(小節番号の帯)をドラッグ。ドラッグ中はその位置で鳴るはずの音が試聴として流れ、該当ノートが水色の輪郭で光ります。指を離すか位置がノートから外れると即止みます(右上メニューの「スクラブ試聴」で OFF にできます)。音源はサウ波のみです。</li>
              <li>テンポは最上段の数値をタップして開く BPM 設定で変更します(数値・スライダー)。同じ画面にメトロノームの ON/OFF があります。ON の間は再生に同期して拍ごとにクリック音が鳴り(小節の1拍目は高く強く)、テンポ数値も拍で色が変わります。再生ガイド専用で録音・書き出しには入りません。状態は保存されます。</li>
              <li>元に戻す / やり直しは最上段のバーにあります。</li>
              <li>ノート内の音名/セント表示は、縮小してもフォントが小さくなって残ります(消えません)。完全に消したい時だけ右上メニューの「ノート名/セント表示」を OFF にしてください。</li>
              <li>変更は自動保存されます。</li>
              <li>キーボード(PC): スペース = 再生 / 停止、Ctrl+C / V / X / D = コピー / 貼り付け / 切り取り / 複製、Ctrl+Z / Ctrl+Shift+Z = 元に戻す / やり直し、Delete = 選択ノート削除、Esc = 選択解除。</li>
              <li>アイコンは Lucide(ISC License)の線画SVGを使用しています。</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
