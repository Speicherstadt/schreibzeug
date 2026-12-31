import { integer, text } from "drizzle-orm/sqlite-core";

/** Times as milliseconds since 1970, set by the server (SQLite has no time type). */
export const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });
export const createdAt = () =>
  timestamp("created_at")
    .notNull()
    .$defaultFn(() => new Date());
export const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
