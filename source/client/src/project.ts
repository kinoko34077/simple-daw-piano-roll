import { z } from "zod";

const noteSchema = z.object({
  id: z.string().min(1).max(64),
  midi: z.number().int().min(0).max(127),
  // start / duration are in steps (1 step = 16th note)
  start: z.number().min(0).max(100000),
  duration: z.number().positive().max(100000),
  cents: z.number().int().min(-100).max(100),
});

const strokeSchema = z.object({
  id: z.string().min(1).max(64),
  color: z.string().min(1).max(32),
  width: z.number().min(1).max(12),
  // points in grid coordinates: x = beats, y = pitch float (midi + fraction)
  points: z
    .array(z.object({ x: z.number(), y: z.number() }))
    .min(1)
    .max(5000),
});

const textMemoSchema = z.object({
  id: z.string().min(1).max(64),
  x: z.number(), // beats
  y: z.number(), // pitch float
  text: z.string().max(300),
  color: z.string().min(1).max(32),
  size: z.number().min(10).max(40),
});

export const projectSchema = z.object({
  bpm: z.number().int().min(40).max(240),
  notes: z.array(noteSchema).max(2000),
  strokes: z.array(strokeSchema).max(500),
  texts: z.array(textMemoSchema).max(500),
});

export const projectResponse = z.object({
  project: projectSchema,
  updatedAt: z.string().nullable(),
});

export type Project = z.infer<typeof projectSchema>;
