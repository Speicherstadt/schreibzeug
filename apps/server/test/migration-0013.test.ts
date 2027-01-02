import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createBlobStore } from "../src/blobs";
import { migrateDatabase } from "../src/db/database";
import { nodes, signatureEvents, signatureRequests, user } from "../src/db/schema";
import { transferFiles } from "../src/files/transfer";
import { eventsOf, logOf } from "../src/signing/events";
import { declineWithLink, signWithLink } from "../src/signing/flow";
import { cancelRequest, listRequests } from "../src/signing/requests";
import { makeServerSignature } from "./harness";
import { databaseUpTo } from "./migration-harness";

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];
const VISITOR = { ip: "192.0.2.9", userId: null };

it("migrates requests in every state, keeps foreign keys whole, and lets the open ones end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "schreibzeug-0013-"));
  const connection = await databaseUpTo(dir, 13);
  const { db } = connection;
  try {
    const blobs = createBlobStore(join(dir, "blobs"));
    const sha = await blobs.put(formular);
    const now = Date.now();
    const later = now + 86_400_000;
    for (const id of ["o", "n", "weg"])
      db.run(
        sql`insert into user (id, name, email, email_verified, created_at, updated_at) values (${id}, ${`Name ${id}`}, ${`${id}@e.org`}, 1, 1, 1)`,
      );
    const node = (id: string, owner: string, trashed: number | null = null) =>
      db.run(sql`insert into nodes (id, owner_id, kind, name, name_key, mime, size, version, created_at, updated_at, trashed_at, trash_root) values
        (${id}, ${owner}, 'file', ${`${id}.pdf`}, ${`${id}.pdf`}, 'application/pdf', 1, 1, 1, 1, ${trashed}, ${trashed ? 1 : 0})`);
    node("f", "o");
    node("f2", "o");
    node("fertig", "o");
    node("papier", "o", 5);
    node("wegdatei", "weg");
    node("geloescht", "o");
    const request = (
      id: string,
      file: string,
      by: string,
      status: string,
      created: number,
      expires: number,
      ended: number | null,
      result: string | null = null,
    ) =>
      db.run(sql`insert into signature_requests (id, file_id, created_by, version, base_sha256, current_sha256, status, created_at, expires_at, ended_at, result_file_id)
        values (${id}, ${file}, ${by}, 1, ${sha}, ${sha}, ${status}, ${created}, ${expires}, ${ended}, ${result})`);
    const signer = (
      id: string,
      req: string,
      position: number,
      status: string,
      signed: number | null,
      declined: number | null,
    ) =>
      db.run(sql`insert into signature_signers (id, request_id, position, name, email, token, status, signed_at, declined_at) values
        (${id}, ${req}, ${position}, ${`P ${id}`}, 'p@e.org', ${`t-${id}`}, ${status}, ${signed}, ${declined})`);
    const fieldOf = (id: string) =>
      db.run(
        sql`insert into signature_fields (id, signer_id, position, page, x, y, width, height) values (${`feld-${id}`}, ${id}, 0, 0, 0.1, 0.8, 0.2, 0.05)`,
      );
    request("offen", "f", "o", "open", 100, later, null);
    signer("a", "offen", 0, "signed", 300, null);
    signer("b", "offen", 1, "pending", null, null);
    request("offen2", "f2", "o", "open", 101, later, null);
    signer("c", "offen2", 0, "pending", null, null);
    request("offen3", "f2", "o", "open", 102, later, null);
    signer("d", "offen3", 0, "pending", null, null);
    request("offen4", "f2", "o", "open", 103, later, null);
    signer("e", "offen4", 0, "pending", null, null);
    request("fertig", "f", "o", "completed", 90, later, 400, "fertig");
    signer("f1", "fertig", 1, "signed", 350, null);
    signer("f0", "fertig", 0, "signed", 400, null);
    request("nein", "f", "o", "declined", 80, later, 500);
    signer("n0", "nein", 0, "signed", 450, null);
    signer("n1", "nein", 1, "declined", null, 500);
    request("abgelaufen", "f", "o", "open", 70, 1000, null);
    signer("x", "abgelaufen", 0, "pending", null, null);
    request("abgebrochen", "papier", "o", "cancelled", 60, later, 600);
    signer("y", "abgebrochen", 0, "signed", 200, null);
    signer("z", "abgebrochen", 1, "pending", null, null);
    request("kontoweg", "wegdatei", "weg", "open", 50, later, null);
    signer("k", "kontoweg", 0, "signed", 51, null);
    request("dateiweg", "geloescht", "o", "completed", 40, later, 42);
    signer("g", "dateiweg", 0, "signed", 42, null);
    for (const id of ["b", "c", "d", "e"]) fieldOf(id);
    db.run(sql`delete from user where id = 'weg'`);
    db.run(sql`delete from nodes where id = 'geloescht'`);

    migrateDatabase(db);
    expect(db.all(sql`pragma foreign_keys`)).toEqual([{ foreign_keys: 1 }]);
    expect(db.all(sql`pragma foreign_key_check`)).toEqual([]);
    expect(db.all(sql`pragma integrity_check`)).toEqual([{ integrity_check: "ok" }]);
    const kinds = (id: string) =>
      eventsOf(db, id).map((e) => [
        e.kind,
        e.at.getTime(),
        e.signerName,
        e.sha256 === sha,
        e.byRequester,
        e.ip,
      ]);
    const created = (at: number) => ["created", at, null, true, true, null];
    expect(kinds("offen")).toEqual([created(100), ["signed", 300, "P a", false, false, null]]);
    expect(kinds("fertig")).toEqual([
      created(90),
      ["signed", 350, "P f1", false, false, null],
      ["signed", 400, "P f0", false, false, null],
    ]);
    expect(kinds("nein")).toEqual([
      created(80),
      ["signed", 450, "P n0", false, false, null],
      ["declined", 500, "P n1", false, false, null],
    ]);
    expect(kinds("abgebrochen")).toEqual([
      created(60),
      ["signed", 200, "P y", false, false, null],
      ["cancelled", 600, null, false, true, null],
    ]);
    expect(kinds("abgelaufen")).toEqual([created(70)]);
    expect(kinds("kontoweg")).toEqual([]);
    expect(kinds("dateiweg")).toEqual([]);
    const listed = listRequests(db, "o", "f", new Date());
    if (!listed.ok) throw new Error();
    const expired = listed.value.find(({ id }) => id === "abgelaufen");
    expect(expired && logOf(db, expired, false).at(-1)).toMatchObject({
      kind: "expired",
      at: new Date(1000).toISOString(),
    });

    const deps = { db, blobs, serverSignature: await makeServerSignature() };
    expect(await signWithLink(deps, "t-b", { strokes: STROKES }, VISITOR, () => new Date())).toEqual({
      ok: true,
      value: { completed: true, mails: [] },
    });
    expect(await signWithLink(deps, "t-c", { strokes: STROKES }, VISITOR, () => new Date())).toEqual({
      ok: true,
      value: { completed: true, mails: [] },
    });
    expect(declineWithLink(deps, "t-d", {}, VISITOR, new Date())).toMatchObject({ ok: true });
    expect(cancelRequest(db, "o", "offen4", null, new Date())).toMatchObject({ ok: true });
    for (const id of ["offen", "offen2"]) {
      const done = db.select().from(signatureRequests).where(eq(signatureRequests.id, id)).get();
      expect(done).toMatchObject({ status: "completed", reportPages: 0 });
      expect(done?.reportFileId).toBeTruthy();
    }
    expect(
      db
        .select()
        .from(nodes)
        .all()
        .map(({ name }) => name)
        .filter((name) => name.includes("(")),
    ).toEqual([
      "f (unterschrieben).pdf",
      "f (Prüfbericht).pdf",
      "f2 (unterschrieben).pdf",
      "f2 (Prüfbericht).pdf",
    ]);
    // Übertragen, dann das alte Konto weg: Das Protokoll geht mit. Dann das neue weg: alles weg.
    const count = db.select().from(signatureEvents).all().length;
    expect(transferFiles(db, "o", { id: "n", email: "n@e.org", folderName: "Von o" })).toMatchObject({
      ok: true,
    });
    db.delete(user).where(eq(user.id, "o")).run();
    expect(db.select().from(signatureEvents).all()).toHaveLength(count);
    db.delete(user).where(eq(user.id, "n")).run();
    expect(db.select().from(signatureEvents).all()).toEqual([]);
    expect(db.all(sql`pragma foreign_key_check`)).toEqual([]);
  } finally {
    connection.close();
    await rm(dir, { recursive: true, force: true });
  }
});
