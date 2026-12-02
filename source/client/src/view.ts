import { TOTAL_STEPS } from "./timeline";
import { SNAP_ITEMS } from "./edit";
import type { Range } from "./playback";

export const VIEW_LS_KEY = "jianyi-daw-pianororu:view";
export const CELL_MIN = 1, CELL_MAX = 48, ROW_MIN = 1, ROW_MAX = 40;
export type ViewState = {
  cellW?: number; rowH?: number; sl?: number; st?: number; metro?: boolean; paletteMin?: boolean; snapIdx?: number;
  followPlay?: boolean; showLabels?: boolean; scrubAudition?: boolean; showMemos?: boolean; loop?: boolean; loopRange?: Range | null; volume?: number;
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
