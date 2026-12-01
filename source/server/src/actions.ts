import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import * as schema from "./schema";

const noteSchema = z.object({
  id: z.string().min(1).max(64),
  midi: z.number().int().min(0).max(127),
  // start / duration are in steps (1 step = 16th note)
  start: z.number().min(0).max(100000),
  duration: z.number().min(0.25).max(100000),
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

const projectSchema = z.object({
  bpm: z.number().int().min(40).max(240),
  notes: z.array(noteSchema).max(2000),
  strokes: z.array(strokeSchema).max(500),
  texts: z.array(textMemoSchema).max(500),
});

const projectResponse = z.object({
  project: projectSchema,
  updatedAt: z.string().nullable(),
});

const emptyProject: z.infer<typeof projectSchema> = {
  bpm: 120,
  notes: [],
  strokes: [],
  texts: [],
};

export const Actions = {
  getProject: defineAction({
    description:
      "Returns the saved piano-roll project (notes with cents, strokes, text memos, BPM), or an empty project.",
    request: z.object({}),
    response: projectResponse,
    async handler(ctx): Promise<z.infer<typeof projectResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.id, 1))
        .limit(1);
      const row = rows[0];
      if (!row) return { project: emptyProject, updatedAt: null };
      let parsed: z.infer<typeof projectSchema> = emptyProject;
      try {
        const result = projectSchema.safeParse(JSON.parse(row.data));
        if (result.success) parsed = result.data;
      } catch {
        parsed = emptyProject;
      }
      return { project: parsed, updatedAt: row.updatedAt.toISOString() };
    },
  }),

  saveProject: defineAction({
    description:
      "Saves the whole piano-roll project (notes with cents, strokes, text memos, BPM).",
    request: z.object({ project: projectSchema }),
    response: z.object({ ok: z.literal(true), updatedAt: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const data = JSON.stringify(args.project);
      const existing = await db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, 1))
        .limit(1);
      if (existing.length > 0) {
        await db
          .update(schema.projects)
          .set({ data, updatedAt: now })
          .where(eq(schema.projects.id, 1));
      } else {
        await db
          .insert(schema.projects)
          .values({ id: 1, data, updatedAt: now });
      }
      return { ok: true as const, updatedAt: now.toISOString() };
    },
  }),
} satisfies ActionsModule;
