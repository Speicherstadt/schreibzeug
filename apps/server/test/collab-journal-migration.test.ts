import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createJournal } from "../src/collab/journal";
import { migrateDatabase } from "../src/db/database";
import { databaseUpTo } from "./migration-harness";

/** Sitzungen von vor der Migration 0012. */

it("lädt offene und beendete Sitzungen von vor 0012_collab_cuts, mit null Kürzungen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
  const { db } = await databaseUpTo(dir, 12);
  try {
    db.run(sql`insert into nodes (id, kind, name, name_key, mime, size, version, created_at, updated_at) values
               ('offen', 'file', 'a.docx', 'a.docx', 'x', 1, 5, 1000, 1000),
               ('beendet', 'file', 'b.docx', 'b.docx', 'x', 1, 6, 1000, 1000)`);
    db.run(sql`insert into collab_sessions
               (file_id, base_version, key, stored_version, saved_index, next_index_user, editor_type, ended_at) values
               ('offen', 5, 'k1', 5, 0, 2, 0, null),
               ('beendet', 5, 'k2', 6, 0, 2, 0, 1000)`);
    db.run(sql`insert into collab_changes (file_id, idx, change, time, user, user_original) values
               ('offen', 0, 'a1', 1000, 'anna1', 'anna')`);
    migrateDatabase(db);
    const failures: unknown[] = [];
    const loaded = createJournal(db, (...args) => failures.push(args)).load(1000, 60_000);
    expect(failures).toEqual([]);
    expect(loaded.open.map(({ session }) => [session.fileId, session.changes.length, session.cuts])).toEqual([
      ["offen", 1, 0],
    ]);
    expect(loaded.ended.map(({ fileId, cuts }) => [fileId, cuts])).toEqual([["beendet", 0]]);
  } finally {
    db.$client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
