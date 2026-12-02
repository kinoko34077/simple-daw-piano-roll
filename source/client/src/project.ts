import { z } from "zod";
import { BOTTOM_MIDI, TOP_MIDI, TOTAL_STEPS, BPM_MIN, BPM_MAX, validGeometry } from "./timeline";
const noteSchema = z.object({
  id: z.string().min(1),
  midi: z.number().int().min(BOTTOM_MIDI).max(TOP_MIDI),
  start: z.number().min(0).max(TOTAL_STEPS),
  duration: z.number().positive().max(TOTAL_STEPS),
  cents: z.number().int().min(-100).max(100),
});
const strokeSchema = z.object({
  id: z.string().min(1), color: z.string().min(1), width: z.number().positive(),
  points: z.array(z.object({ x: z.number(), y: z.number() })).min(1),
});
const textMemoSchema = z.object({
  id: z.string().min(1), x: z.number(), y: z.number(), text: z.string(),
  color: z.string().min(1), size: z.number().min(10).max(40),
});
const unique = (items: { id: string }[]) => new Set(items.map(x => x.id)).size === items.length;
const recoverableProjectSchema = z.object({
  bpm: z.number().min(BPM_MIN).max(BPM_MAX),
  notes: z.array(noteSchema.refine(n => n.start < TOTAL_STEPS || validGeometry(n), "note starts outside roll")).refine(unique, "duplicate note id"),
  strokes: z.array(strokeSchema).refine(unique, "duplicate stroke id"),
  texts: z.array(textMemoSchema).refine(unique, "duplicate text id"),
});
export const projectSchema = recoverableProjectSchema.refine(p => p.notes.every(validGeometry), "note outside roll");
export const projectResponse = z.object({ project: projectSchema, updatedAt: z.string().nullable() });
export const storedProjectResponse = z.object({ project: recoverableProjectSchema, updatedAt: z.string().nullable() });
export type Project = z.infer<typeof projectSchema>;
const geometryKey = (n: Project["notes"][number]) => JSON.stringify([n.midi,n.start,n.duration]);
// Only the end-overflow geometry actually read from old storage is
// grandfathered. Undo may restore it; new out-of-range geometry may not be saved.
export const legacyGeometry = (p: Project) => new Map(p.notes.filter(n => !validGeometry(n)).map(n => [n.id,geometryKey(n)]));
export function validateForSave(p: Project, legacy: ReadonlyMap<string,string>) {
  const parsed = recoverableProjectSchema.parse(p);
  if (parsed.notes.some(n => !validGeometry(n) && legacy.get(n.id) !== geometryKey(n)))
    throw new Error("新たな範囲外ノートは保存できません。");
  return parsed;
}
