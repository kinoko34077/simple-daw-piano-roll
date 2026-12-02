import type { Project } from "./project";
import { STEPS_PER_BEAT, STEPS_PER_BAR, TOTAL_STEPS } from "./timeline";

export type Range = { start: number; end: number };

// All loop-edge controls share the same one-step minimum and roll bounds.
// Retain identity when clamping leaves the applied range unchanged.
export function moveLoopEdge(range: Range, edge: keyof Range, step: number): Range {
  const next = edge === "start"
    ? Math.min(range.end - 1, Math.max(0, step))
    : Math.min(TOTAL_STEPS, Math.max(range.start + 1, step));
  return next === range[edge] ? range : { ...range, [edge]: next };
}
export type Plan = {
  notes: Project["notes"];
  loop: boolean;
  range: Range;
  start: number;
  secondsPerStep: number;
  metro: boolean;
};
type Event =
  | { kind: "note"; at: number; end: number; midi: number; cents: number }
  | { kind: "click"; at: number; accent: boolean };

export function makePlan(project: Project, loop: boolean, range: Range | null, start: number, metro: boolean): Plan {
  const effective = loop && range ? range : { start: 0, end: TOTAL_STEPS };
  const position = start >= effective.start && start < effective.end ? start : effective.start;
  return { notes: project.notes, loop, range: effective, start: position, secondsPerStep: 60 / project.bpm / STEPS_PER_BEAT, metro };
}
export function positionAt(plan: Plan, absolute: number): number {
  const { start, end } = plan.range;
  if (!plan.loop) return Math.min(end, Math.max(start, absolute));
  return start + ((Math.max(start, absolute) - start) % (end - start));
}

// Use an unwrapped clock. Every scheduling window is half-open; a
// loop cycle never restarts the clock. A note crossing the beginning
// of a cycle/seek is resumed only for the portion inside that cycle.
export function eventsIn(plan: Plan, from: number, to: number, resumeAt = plan.start): Event[] {
  const events: Event[] = [];
  const { start, end } = plan.range;
  const length = end - start;
  if (!(length > 0)) return events;
  let cursor = Math.max(from, plan.start);
  const limit = plan.loop ? to : Math.min(to, end);
  while (cursor < limit) {
    const base = plan.loop ? start + Math.floor((cursor - start) / length) * length : start;
    const cycleEnd = base + length;
    const chunkEnd = Math.min(limit, cycleEnd);
    if (!(chunkEnd > cursor)) break;
    for (const n of plan.notes) {
      const at = Math.max(base, resumeAt, base + n.start - start);
      const noteEnd = Math.min(cycleEnd, base + n.start + n.duration - start);
      if (at >= cursor && at < chunkEnd && noteEnd > at)
        events.push({ kind: "note", at, end: noteEnd, midi: n.midi, cents: n.cents });
    }
    if (plan.metro) {
      const scoreCursor = start + cursor - base;
      for (let beat = Math.ceil(scoreCursor / STEPS_PER_BEAT) * STEPS_PER_BEAT;
        base + beat - start < chunkEnd; beat += STEPS_PER_BEAT) {
        const at = base + beat - start;
        if (at >= cursor) events.push({ kind: "click", at, accent: beat % STEPS_PER_BAR === 0 });
      }
    }
    cursor = chunkEnd;
  }
  return events.sort((a, b) => a.at - b.at);
}

export function envelopeTimes(duration: number) {
  return {
    attack: Math.min(0.008, duration * 0.25),
    release: Math.min(0.06, duration * 0.35),
  };
}
