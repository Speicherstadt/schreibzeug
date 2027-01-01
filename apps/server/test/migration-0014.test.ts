import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { migrateDatabase } from "../src/db/database";
import { findOwnRequest, findSigning, recordDecline } from "../src/signing/requests";
import { toSignatureRequest } from "../src/signing/routes";
import { databaseUpTo } from "./migration-harness";

/**
 * Gründe von vor #730 schrieb jemand, ohne zu wissen, dass der Eigentümer sie liest: Sie bleiben
 * gespeichert, aber niemand bekommt sie zu sehen. Wer danach ablehnt, weiß es aus dem Dialog.
 */
it("keeps a reason from before the dialog said who reads it, and shows it to no one (#730)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "schreibzeug-0014-"));
  const connection = await databaseUpTo(dir, 14);
  const { db } = connection;
  try {
    const now = new Date();
    db.run(
      sql`insert into user (id, name, email, email_verified, created_at, updated_at) values ('o', 'Olga', 'o@e.org', 1, 1, 1)`,
    );
    db.run(sql`insert into nodes (id, owner_id, kind, name, name_key, mime, size, version, created_at, updated_at) values
      ('f', 'o', 'file', 'f.pdf', 'f.pdf', 'application/pdf', 1, 1, 1, 1)`);
    for (const [id, status] of [
      ["alt", "declined"],
      ["neu", "open"],
    ] as const)
      db.run(sql`insert into signature_requests (id, file_id, created_by, version, base_sha256, current_sha256, status, created_at, expires_at)
        values (${id}, 'f', 'o', 1, 'x', 'x', ${status}, 1, ${now.getTime() + 86_400_000})`);
    db.run(sql`insert into signature_signers (id, request_id, position, name, email, token, status, declined_at, decline_reason) values
      ('a', 'alt', 0, 'Anna', '', 't-alt', 'declined', 2, 'Nur für mich notiert.'),
      ('b', 'neu', 0, 'Bernd', '', 't-neu', 'pending', null, null)`);

    migrateDatabase(db);
    const signing = findSigning(db, "t-neu", now);
    if (!signing.ok) throw new Error(signing.error.message);
    recordDecline(db, signing.value, { reason: "Zu teuer.", visitor: { ip: null, userId: null } }, now);

    const reasonIn = (id: string) => {
      const found = findOwnRequest(db, "o", id, now);
      if (!found.ok) throw new Error(found.error.message);
      return toSignatureRequest(found.value).signers[0]?.declineReason;
    };
    expect(reasonIn("alt")).toBeNull();
    expect(reasonIn("neu")).toBe("Zu teuer.");
    expect(db.all(sql`select decline_reason from signature_signers where id = 'a'`)).toEqual([
      { decline_reason: "Nur für mich notiert." },
    ]);
  } finally {
    connection.close();
    await rm(dir, { recursive: true, force: true });
  }
});
