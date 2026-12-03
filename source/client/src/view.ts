import { TOTAL_STEPS, TOP_MIDI, BOTTOM_MIDI, STEPS_PER_BEAT, STEPS_PER_BAR } from "./timeline";
import { SNAP_ITEMS } from "./edit";
import type { Range } from "./playback";

export const VIEW_LS_KEY = "jianyi-daw-pianororu:view";
export const CELL_MIN = 1, CELL_MAX = 48, ROW_MIN = 1, ROW_MAX = 40;
export const KEY_W = 44, RULER_H = 22;
export type ViewState = {
  cellW?: number; rowH?: number; sl?: number; st?: number; metro?: boolean; paletteMin?: boolean; snapIdx?: number;
  followPlay?: boolean; showLabels?: boolean; scrubAudition?: boolean; showMemos?: boolean; loop?: boolean; loopRange?: Range | null; volume?: number; inputCents?: number;
};
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export function parseView(input: unknown): ViewState {
  const o = record(input), result: ViewState = {};
  for (const [key, lo, hi] of [["cellW", CELL_MIN, CELL_MAX], ["rowH", ROW_MIN, ROW_MAX],
    ["sl", 0, Number.MAX_SAFE_INTEGER], ["st", 0, Number.MAX_SAFE_INTEGER], ["volume", 0, 1]] as const) {
    const v = o[key];
    if (finite(v)) result[key] = Math.min(hi, Math.max(lo, v));
  }
  for (const key of ["metro", "paletteMin", "followPlay", "showLabels", "scrubAudition", "showMemos", "loop"] as const) {
    const v = o[key]; if (typeof v === "boolean") result[key] = v;
  }
  if (finite(o.inputCents) && Number.isInteger(o.inputCents) && o.inputCents >= -100 && o.inputCents <= 100) result.inputCents = o.inputCents;
  if (finite(o.snapIdx) && Number.isInteger(o.snapIdx) && o.snapIdx >= 0 && o.snapIdx < SNAP_ITEMS.length) result.snapIdx = o.snapIdx;
  if (o.loopRange === null) result.loopRange = null;
  else {
    const range = record(o.loopRange);
    if (finite(range.start) && finite(range.end) && Number.isInteger(range.start) && Number.isInteger(range.end) &&
        range.start >= 0 && range.end <= TOTAL_STEPS && range.start < range.end)
      result.loopRange = { start: range.start, end: range.end };
  }
  return result;
}
export function loadView(): ViewState {
  try { const raw = localStorage.getItem(VIEW_LS_KEY); return raw ? parseView(JSON.parse(raw)) : {}; } catch { return {}; }
}
export function persistView(patch: ViewState): boolean {
  try {
    const raw = localStorage.getItem(VIEW_LS_KEY);
    let previous: ViewState = {};
    try { if (raw) previous = parseView(JSON.parse(raw)); } catch { /* restore valid preferences */ }
    const next = JSON.stringify(parseView({ ...previous, ...parseView(patch) }));
    if (next !== raw) localStorage.setItem(VIEW_LS_KEY, next);
    return true;
  } catch { return false; }
}

// Pinch/pan geometry is independent of the DOM and pointer lifetime.
// Screen coordinates are px, anchorStep is a musical step, and
// anchorPitch is the fractional MIDI pitch at the initial midpoint.
type Point = { x: number; y: number };
type Origin = { left: number; top: number };
type ViewSnapshot = { sl: number; st: number; cellW: number; rowH: number };
type ZoomAxis = "x" | "y" | "both";
export type PinchState = {
  mode: "undecided" | "pan" | "zoom";
  axis: ZoomAxis | null;
  mx0: number; my0: number; dist0: number; dx0: number; dy0: number;
  initial: ViewSnapshot;
  anchorStep: number; anchorPitch: number;
  lastMx: number; lastMy: number;
};
type PinchChange =
  | { kind: "pan"; sl: number; st: number }
  | { kind: "zoom"; cellW?: number; rowH?: number };

export function beginPinchState(a: Point, b: Point, initial: ViewSnapshot, rect?: Origin): PinchState {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  return {
    mode: "undecided", axis: null,
    mx0: mx, my0: my,
    dist0: Math.hypot(b.x - a.x, b.y - a.y),
    dx0: Math.abs(b.x - a.x), dy0: Math.abs(b.y - a.y),
    initial: { ...initial },
    anchorStep: rect ? (initial.sl + mx - rect.left - KEY_W) / initial.cellW : 0,
    anchorPitch: rect ? TOP_MIDI + 1 - (initial.st + my - rect.top - RULER_H) / initial.rowH : 60,
    lastMx: mx, lastMy: my,
  };
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// A soft baseline prevents unbounded ratios from nearly aligned fingers.
const axisScale = (cur: number, start: number) =>
  start >= 24 ? cur / start : (cur + 40) / (start + 40);

// Mutate only this session's decision and last midpoint. Session identity
// is stable so the caller can discard stale animation-frame callbacks.
export function advancePinch(p: PinchState, a: Point, b: Point): PinchChange | null {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  p.lastMx = mx; p.lastMy = my;
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  if (p.mode === "undecided") {
    const distDelta = Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - p.dist0);
    const midMove = Math.hypot(mx - p.mx0, my - p.my0);
    if (distDelta < 7 && midMove < 7) return null;
    if (distDelta >= midMove) {
      const chX = Math.abs(dx - p.dx0), chY = Math.abs(dy - p.dy0);
      const dom = Math.max(chX, chY), sub = Math.min(chX, chY);
      if (dom < 12) return null;
      p.mode = "zoom";
      p.axis = dom >= sub * 2 ? (chX >= chY ? "x" : "y") : "both";
    } else p.mode = "pan";
  }
  if (p.mode === "pan") return {
    kind: "pan", sl: p.initial.sl - (mx - p.mx0), st: p.initial.st - (my - p.my0),
  };
  const change: PinchChange = { kind: "zoom" };
  if (p.axis === "x" || p.axis === "both") change.cellW = clamp(p.initial.cellW * axisScale(dx, p.dx0), CELL_MIN, CELL_MAX);
  if (p.axis === "y" || p.axis === "both") change.rowH = clamp(p.initial.rowH * axisScale(dy, p.dy0), ROW_MIN, ROW_MAX);
  return change;
}
export function pinchAnchorScroll(p: PinchState, cellW: number, rowH: number, rect: Origin): { sl?: number; st?: number } {
  if (p.mode !== "zoom") return {};
  const result: { sl?: number; st?: number } = {};
  if (p.axis === "x" || p.axis === "both") result.sl = p.anchorStep * cellW + KEY_W - (p.lastMx - rect.left);
  if (p.axis === "y" || p.axis === "both") result.st = (TOP_MIDI + 1 - p.anchorPitch) * rowH + RULER_H - (p.lastMy - rect.top);
  return result;
}

export function gridPosition(x: number, y: number, cellW: number, rowH: number) {
  const stepFloat = x / cellW;
  return {
    x, y, stepFloat,
    pitchFloat: TOP_MIDI + 1 - y / rowH,
    midi: clamp(TOP_MIDI - Math.floor(y / rowH), BOTTOM_MIDI, TOP_MIDI),
    beats: stepFloat / STEPS_PER_BEAT,
  };
}
// Memos store beats and fractional MIDI pitch, not screen pixels.
export function memoPoint(pt: Point, cellW: number, rowH: number) {
  return { x: pt.x * STEPS_PER_BEAT * cellW, y: (TOP_MIDI + 1 - pt.y) * rowH };
}
export function strokePolyline(points: readonly Point[], cellW: number, rowH: number): string {
  return points.map(pt => {
    const p = memoPoint(pt, cellW, rowH);
    return `${Math.max(0, p.x)},${p.y}`;
  }).join(" ");
}

// Project every boundary from its musical index, never from a repeated
// raster tile or an accumulated rounded interval. Four paths keep the
// DOM size independent of the number of boundaries.
export function gridLinePaths(cellW: number, rowH: number) {
  const rows = TOP_MIDI - BOTTOM_MIDI + 1;
  const w = TOTAL_STEPS * cellW, h = rows * rowH;
  const bars: string[] = [], beats: string[] = [], steps: string[] = [], pitches: string[] = [];
  for (let i = 0; i <= TOTAL_STEPS; i++) {
    const x = i * cellW;
    const group = i % STEPS_PER_BAR === 0 ? bars : i % STEPS_PER_BEAT === 0 ? beats : steps;
    group.push(`M${x} 0V${h}`);
  }
  for (let i = 0; i <= rows; i++) pitches.push(`M0 ${i * rowH}H${w}`);
  return { bars: bars.join(" "), beats: beats.join(" "), steps: steps.join(" "), pitches: pitches.join(" ") };
}
