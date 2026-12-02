// Product time axis, shared by editing, rendering, audio and MIDI.
export const TOTAL_BARS = 8;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BEAT = 4;
export const MIDI_TICKS_PER_BEAT = 480;
export const STEPS_PER_BAR = BEATS_PER_BAR * STEPS_PER_BEAT;
export const TOTAL_STEPS = TOTAL_BARS * STEPS_PER_BAR;
export const BOTTOM_MIDI = 0;
export const TOP_MIDI = 119;
export const GEOMETRY_EPS = 1e-9;
export const BPM_MIN = 40;
export const BPM_MAX = 240;

export type Geometry = { midi: number; start: number; duration: number };
export function visibleDuration(n: Geometry): number {
  return Math.max(0, Math.min(n.duration, TOTAL_STEPS - n.start));
}
export function validGeometry(n: Geometry): boolean {
  return Number.isInteger(n.midi) && n.midi >= BOTTOM_MIDI && n.midi <= TOP_MIDI &&
    Number.isFinite(n.start) && Number.isFinite(n.duration) && n.start >= 0 && n.duration > 0 &&
    n.start + n.duration <= TOTAL_STEPS + GEOMETRY_EPS;
}

// MIDI note number plus an independent cent offset, A4 = 440 Hz.
export const freqOf = (midi: number, cents: number): number =>
  440 * Math.pow(2, (midi - 69) / 12 + cents / 1200);

// Raw extent is used for editing; visible extent clips legacy overflow
// only for view fitting. Neither changes the original geometry.
export function noteExtent(notes: readonly Geometry[], visible = false) {
  if (!notes.length) return null;
  let start = Infinity, end = -Infinity, low = Infinity, high = -Infinity;
  for (const n of notes) {
    start = Math.min(start, n.start);
    end = Math.max(end, n.start + (visible ? visibleDuration(n) : n.duration));
    low = Math.min(low, n.midi);
    high = Math.max(high, n.midi);
  }
  return { start, end, low, high };
}
