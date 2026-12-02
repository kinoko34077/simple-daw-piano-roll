import { z } from "zod";
import { BOTTOM_MIDI, TOP_MIDI, TOTAL_STEPS, GEOMETRY_EPS, BPM_MIN, BPM_MAX } from "./timeline";
const noteSchema = z.object({
  id: z.string().min(1),
  midi: z.number().int().min(BOTTOM_MIDI).max(TOP_MIDI),
  start: z.number().min(0).max(TOTAL_STEPS),
  duration: z.number().positive().max(TOTAL_STEPS),
  cents: z.number().int().min(-100).max(100),
}).refine(n => n.start + n.duration <= TOTAL_STEPS + GEOMETRY_EPS, "note outside roll");
const strokeSchema = z.object({
  id: z.string().min(1), color: z.string().min(1), width: z.number().positive(),
  points: z.array(z.object({ x: z.number(), y: z.number() })).min(1),
});
const textMemoSchema = z.object({
  id: z.string().min(1), x: z.number(), y: z.number(), text: z.string(),
  color: z.string().min(1), size: z.number().min(10).max(40),
});
const unique = (items: { id: string }[]) => new Set(items.map(x => x.id)).size === items.length;
export const projectSchema = z.object({
  bpm: z.number().min(BPM_MIN).max(BPM_MAX),
  notes: z.array(noteSchema).refine(unique, "duplicate note id"),
  strokes: z.array(strokeSchema).refine(unique, "duplicate stroke id"),
  texts: z.array(textMemoSchema).refine(unique, "duplicate text id"),
});
export const projectResponse = z.object({ project: projectSchema, updatedAt: z.string().nullable() });
export type Project = z.infer<typeof projectSchema>;
