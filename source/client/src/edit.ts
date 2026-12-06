import type { Project } from "./project";
import { TOTAL_STEPS, STEPS_PER_BEAT, MIDI_TICKS_PER_BEAT, STEPS_PER_BAR, noteExtent, TOP_MIDI, BOTTOM_MIDI, GEOMETRY_EPS, validGeometry, type Geometry } from "./timeline";
export { TOP_MIDI, BOTTOM_MIDI, validGeometry } from "./timeline";

export const MIN_DURATION = STEPS_PER_BEAT / MIDI_TICKS_PER_BEAT; // one MIDI tick; not a snap grid
export const FREE_NUDGE = 0.25;
export type Note = Project["notes"][number];
type SnapMode = "floor" | "round" | "ceil";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const EPS = GEOMETRY_EPS;

// Reverse hit order matches the existing topmost-first edit contract.
export function lastWhere<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item !== undefined && predicate(item)) return item;
  }
}
export function noteAt(notes: Note[], midi: number, step: number, foreground?: (n: Note) => boolean): Note | undefined {
  const contains = (n: Note) => n.midi === midi && step >= n.start && step < n.start + n.duration;
  if (!foreground) return lastWhere(notes, contains);
  // Keep the first ordinary hit while seeking the topmost foreground hit.
  let fallback: Note | undefined;
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (n === undefined || !contains(n)) continue;
    if (foreground(n)) return n;
    fallback ??= n;
  }
  return fallback;
}
// Keyboard navigation needs only the immediate neighbour in the stable
// musical order, not a sorted copy of the entire roll.
export function adjacentNote(notes: readonly Note[], id: string, axis: "time" | "pitch", direction: -1 | 1): Note | undefined {
  const compare = axis === "pitch"
    ? (a: Note, b: Note) => b.midi - a.midi || a.start - b.start
    : (a: Note, b: Note) => a.start - b.start || b.midi - a.midi;
  const anchorIndex = notes.findIndex(n => n.id === id);
  const anchor = notes[anchorIndex];
  if (!anchor && direction < 0) return undefined;
  let best: Note | undefined;
  let bestIndex = -1;
  for (const [i, n] of notes.entries()) {
    // Source index is the implicit tie-break in the previous stable sort.
    if (anchor && direction * (compare(n, anchor) || i - anchorIndex) <= 0) continue;
    if (!best || direction * (compare(n, best) || i - bestIndex) < 0) {
      best = n;
      bestIndex = i;
    }
  }
  return best;
}

export function firstNote(notes: readonly Note[]): Note | undefined {
  let first: Note | undefined;
  for (const n of notes) {
    if (!first || n.start < first.start) first = n;
  }
  return first;
}

export function mapChanged<T>(items: T[], map: (value: T) => T): T[] {
  let next: T[] | undefined;
  for (const [i, item] of items.entries()) {
    const value = map(item);
    if (value !== item) (next ??= items.slice())[i] = value;
  }
  return next ?? items;
}
export function patchItem<T extends object>(item: T, patch: Partial<T>): T {
  return (Object.keys(patch) as (keyof T)[]).some(key => item[key] !== patch[key])
    ? { ...item, ...patch } : item;
}
export function timeBetween(value: number, lo: number, hi: number, snap: number, mode: SnapMode): number | null {
  if (hi < lo || !Number.isFinite(value)) return null;
  if (!(snap > 0)) return clamp(value, lo, hi);
  const minIndex = Math.ceil(lo / snap - EPS), maxIndex = Math.floor(hi / snap + EPS);
  if (minIndex > maxIndex) return null;
  const scaled = value / snap;
  const index = mode === "floor" ? Math.floor(scaled + EPS) : mode === "ceil" ? Math.ceil(scaled - EPS) : Math.round(scaled);
  return clamp(clamp(index, minIndex, maxIndex) * snap, lo, hi);
}
export function createGeometry(midi: number, time: number, snap: number): Geometry {
  const start = timeBetween(time, 0, TOTAL_STEPS - MIN_DURATION, snap, "floor") ?? 0;
  return { midi: clamp(Math.round(midi), BOTTOM_MIDI, TOP_MIDI), start, duration: Math.min(STEPS_PER_BEAT, TOTAL_STEPS - start) };
}
export function resizeDuration(start: number, end: number, snap: number): number | null {
  if (start < 0 || start >= TOTAL_STEPS) return null;
  const minEnd = Math.min(TOTAL_STEPS, start + MIN_DURATION);
  const result = timeBetween(end, minEnd, TOTAL_STEPS, snap, "ceil");
  return result === null ? null : result - start;
}
function groupBounds(group: Geometry[]) {
  if (!group.length || !group.every(n => Number.isInteger(n.midi) && n.midi >= BOTTOM_MIDI && n.midi <= TOP_MIDI &&
      Number.isFinite(n.start) && n.start >= 0 && n.start < TOTAL_STEPS &&
      Number.isFinite(n.duration) && n.duration > 0 && n.duration <= TOTAL_STEPS)) return null;
  const extent = noteExtent(group);
  if (!extent) return null;
  const loTime = -extent.start;
  const hiTime = TOTAL_STEPS - extent.end;
  if (hiTime < loTime - EPS) return null;
  return {
    loTime, hiTime: Math.max(loTime, hiTime),
    loPitch: BOTTOM_MIDI - extent.low,
    hiPitch: TOP_MIDI - extent.high,
  };
}
function resolveDelta(b: ReturnType<typeof groupBounds>, anchor: Geometry, time: number, midi: number, snap: number) {
  if (!b) return { time: 0, pitch: 0 };
  const target = timeBetween(time, anchor.start + b.loTime, anchor.start + b.hiTime, snap, "round");
  return target === null ? { time: 0, pitch: 0 } : { time: target - anchor.start, pitch: clamp(Math.round(midi) - anchor.midi, b.loPitch, b.hiPitch) };
}
export function dragDelta(group: Geometry[], anchor: Geometry, time: number, midi: number, snap: number) {
  return resolveDelta(groupBounds(group), anchor, time, midi, snap);
}
// A drag's selected notes and bounds are a snapshot of the press,
// not a moving target. Compute them once, then resolve each pointer.
export function prepareMove(group: Note[], id: string) {
  const byId = new Map(group.map(n => [n.id, n]));
  const anchor = byId.get(id);
  if (!anchor) return null;
  const bounds = groupBounds(group);
  return {
    anchor,
    delta: (time: number, midi: number, snap: number) => resolveDelta(bounds, anchor, time, midi, snap),
    apply: (notes: Note[], time: number, pitch: number) => mapChanged(notes, n => {
      const original = byId.get(n.id);
      return original ? patchItem(n, { start: Math.max(0, original.start + time), midi: original.midi + pitch }) : n;
    }),
  };
}
export function translateSelected(notes: Note[], ids: string[], time: number, pitch: number): Note[] {
  const set = new Set(ids), group = notes.filter(n => set.has(n.id)), b = groupBounds(group);
  if (!b || time < b.loTime - EPS || time > b.hiTime + EPS || pitch < b.loPitch || pitch > b.hiPitch || (!time && !pitch)) return notes;
  return notes.map(n => set.has(n.id) ? { ...n, start: Math.max(0,n.start + time), midi: n.midi + pitch } : n);
}
export function quantizeSelected(notes: Note[], ids: string[], step: number): Note[] {
  if (!(step > 0)) return notes;
  const set = new Set(ids);
  return mapChanged(notes,n => {
    if (!set.has(n.id) || !validGeometry(n)) return n;
    const start = timeBetween(n.start, 0, TOTAL_STEPS - n.duration, step, "round");
    return start === null || start === n.start ? n : { ...n, start };
  });
}
export function fitCopies<T extends Geometry>(items: T[], anchor: number, snap: number): T[] | null {
  if (!items.length || !items.every(validGeometry)) return null;
  const extent = noteExtent(items);
  if (!extent) return null;
  const first = extent.start;
  const span = extent.end - first;
  const start = timeBetween(anchor, 0, Math.max(0, TOTAL_STEPS - span), snap, "floor");
  if (start === null) return null;
  return items.map(n => ({ ...n, start: start + (n.start - first) }));
}

// Quantize / snap intervals, labelled exactly as FL Studio's Piano
// roll snap menu (English kept as-is). step = the snap interval in
// 16th-step units (1 beat = 4 steps, 1 bar = 16 steps). "(none)" is
// index 0 and means the magnet is OFF (no snapping at all); any other
// item means the magnet is ON at that interval. There is no second
// division control anywhere — this list, chosen at the magnet button, is
// the single source.
export const SNAP_ITEMS = [
  { label: "(none)", step: 0 },
  { label: "Step", step: 1 },
  { label: "1/6 step", step: 1 / 6 },
  { label: "1/4 step", step: 0.25 },
  { label: "1/3 step", step: 1 / 3 },
  { label: "1/2 step", step: 0.5 },
  { label: "1/6 beat", step: STEPS_PER_BEAT / 6 },
  { label: "1/4 beat", step: STEPS_PER_BEAT / 4 },
  { label: "1/3 beat", step: STEPS_PER_BEAT / 3 },
  { label: "1/2 beat", step: STEPS_PER_BEAT / 2 },
  { label: "Beat", step: STEPS_PER_BEAT },
  { label: "Bar", step: STEPS_PER_BAR },
] as const;
