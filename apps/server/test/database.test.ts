import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { connect } from "../src/db/database";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "schreibzeug-database-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** In einem eigenen Prozess: bun:sqlite wartet synchron, in diesem hier gäbe die Sperre niemand frei. */
const LOCK_BRIEFLY = `
  import { Database } from "bun:sqlite";
  const sqlite = new Database(process.env.LOCKED, { create: true });
  sqlite.exec("CREATE TABLE other (x); BEGIN EXCLUSIVE; INSERT INTO other VALUES (1)");
  console.log("locked");
  await Bun.sleep(300);
  sqlite.exec("COMMIT");
  sqlite.close();
`;

// Etwa vom Server davor, der beim Neustart noch schließt.
it("waits while another process has the database locked, instead of failing at the start", async () => {
  const path = join(dir, "schreibzeug.db");
  const other = Bun.spawn(["bun", "-e", LOCK_BRIEFLY], {
    env: { ...process.env, LOCKED: path },
    stdout: "pipe",
    stderr: "inherit",
  });
  const { value } = await other.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toBe("locked\n");

  const { db, close } = connect(path);
  expect(db.values("SELECT x FROM other")).toEqual([[1]]);
  close();
  expect(await other.exited).toBe(0);
});
