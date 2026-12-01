import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One project row (id = 1) holding the whole piano-roll project as JSON:
// notes (with per-note cents), handwriting strokes, and text memos.
export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey(),
  data: text("data").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
