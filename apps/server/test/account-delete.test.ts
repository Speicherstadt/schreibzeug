import { join } from "node:path";
import { accountContentsSchema, nodeSchema } from "@schreibzeug/files-api";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteAccount } from "../src/accounts/delete";
import { createToken } from "../src/auth/tokens";
import { BLOB_GRACE_MS, collectBlobs } from "../src/blob-collection";
import { createBlobStore } from "../src/blobs";
import { accountStatus, nodes, pendingShares, shares, signatureRequests, versions } from "../src/db/schema";
import { dump, errorCode, json, type Person, type Steps, stepsOn, tablesNaming } from "./account-harness";
import { startServer, type TestServer } from "./harness";

/**
 * Ein Konto löschen (#153, docs/internals/accounts-internals.md „Deleting an account“): wer es darf, was mit den Dateien
 * geschieht, dass nichts vom Konto übrig bleibt und dass bei einem Fehler nichts halb gelöscht ist.
 */

let server: TestServer;
let steps: Steps;
/** Das erste Konto des Servers: Admin. */
let ada: Person;
beforeAll(async () => {
  server = await startServer({ pendingShares: true });
  steps = stepsOn(server);
  ada = await steps.person("Ada");
});
afterAll(() => server?.stop());

const accountIds = async () =>
  ((await (await steps.call("/api/admin/accounts", ada)).json()) as Array<{ id: string }>).map(
    ({ id }) => id,
  );
const nodeExists = (id: string) => server.db.select().from(nodes).where(eq(nodes.id, id)).get() !== undefined;
const makeAdmin = (id: string, admin = ada) =>
  steps.call(`/api/admin/accounts/${id}/role`, admin, json("PUT", { role: "admin" }));

describe("deleting an account", () => {
  it("is for admins in the app only, and a refusal changes nothing", async () => {
    const mallory = await steps.person("Mallory");
    const ziel = await steps.person("Ziel");
    await steps.upload(ziel, "Bleibt.txt", "x");
    const seen = await steps.contents(ada, ziel.id);
    const token = await steps.call("/api/tokens", ada, json("POST", { name: "Skript", scope: "write" }));
    const bearer = { authorization: `Bearer ${((await token.json()) as { token: string }).token}` };
    const body = json("POST", { files: { action: "delete", seen } });
    const path = `/api/admin/accounts/${ziel.id}`;
    const before = dump(server).nodes;

    const refused: Array<[Promise<Response>, number, string]> = [
      [steps.call(`${path}/delete`, mallory, body) as Promise<Response>, 403, "admin_only"],
      [steps.call(`${path}/contents`, mallory) as Promise<Response>, 403, "admin_only"],
      [
        steps.call(`${path}/delete`, undefined, { ...body, headers: bearer }) as Promise<Response>,
        403,
        "app_only",
      ],
      [
        steps.call(`${path}/delete`, ada, {
          ...body,
          headers: { origin: "https://evil.example" },
        }) as Promise<Response>,
        403,
        "foreign_origin",
      ],
      [steps.call(`${path}/delete`, undefined, body) as Promise<Response>, 401, "signed_out"],
    ];
    for (const [reply, status, code] of refused) {
      expect((await reply).status).toBe(status);
      expect(await errorCode(await reply)).toBe(code);
    }
    expect(await accountIds()).toContain(ziel.id);
    expect(dump(server).nodes).toEqual(before);
  });

  it("answers 404 for an account that does not exist", async () => {
    expect((await steps.call("/api/admin/accounts/gibt-es-nicht/contents", ada)).status).toBe(404);
    const reply = await steps.transferTo(ada, "gibt-es-nicht", ada.id);
    expect(reply.status).toBe(404);
    expect(await errorCode(reply)).toBe("account_not_found");
  });

  it("says before how many files and signature requests there are, and where others worked", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const team = await steps.folder(ben, "Team");
    await steps.share(ben, team.id, clara);
    await steps.upload(ben, "Allein.txt", "ben");
    const edited = await steps.upload(ben, "Gemeinsam.txt", "ben", team.id);
    await steps.save(clara, edited.id, "clara");
    await steps.upload(clara, "Von Clara.txt", "clara", team.id);
    const trashed = await steps.upload(ben, "Weg.txt", "weg");
    await steps.call(`/api/nodes/${trashed.id}/trash`, ben, { method: "POST" });
    await steps.signatureRequest(ben, "Offen.pdf");
    const done = await steps.signatureRequest(ben, "Fertig.pdf");
    expect((await steps.sign(done.token)).status).toBe(200);

    // Vier Dateien, zwei PDF und das fertig unterschriebene; der Papierkorb zählt mit, Ordner nicht.
    expect(await steps.contents(ada, ben.id)).toEqual({
      files: 7,
      withOthers: 2,
      signatureRequests: 2,
      openSignatureRequests: 1,
    });
  });

  it("counts a request that ran out as one, but not as open", async () => {
    const ben = await steps.person("Ben");
    await steps.signatureRequest(ben, "Offen.pdf");
    const { request } = await steps.signatureRequest(ben, "Abgelaufen.pdf");
    server.db
      .update(signatureRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(signatureRequests.id, request.id))
      .run();
    expect(await steps.contents(ada, ben.id)).toMatchObject({
      signatureRequests: 2,
      openSignatureRequests: 1,
    });
  });

  it("counts the work of an account that is gone as someone else's", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    await steps.upload(ben, "Von Ben.txt", "ben");
    await steps.upload(clara, "Von Clara.txt", "clara");
    await steps.transferTo(ada, clara.id, ben.id);
    expect(await steps.contents(ada, ben.id)).toMatchObject({ files: 2, withOthers: 1 });
  });
});

describe("transferring the files", () => {
  it("hands them over with versions, shares, links and signature requests, in a folder of their own", async () => {
    const ben = await steps.person("Ben Kurz");
    const clara = await steps.person("Clara");
    const dora = await steps.person("Dora");
    const project = await steps.folder(ben, "Projekt");
    const inside = await steps.folder(ben, "Unterordner", project.id);
    const file = await steps.upload(ben, "Angebot.txt", "eins", inside.id);
    await steps.save(ben, file.id, "zwei");
    await steps.share(ben, project.id, dora);
    await steps.save(dora, file.id, "drei");
    await steps.share(ben, file.id, clara, "view");
    const link = await steps.invite(ben, project.id);
    const open = await steps.signatureRequest(ben, "Vertrag.pdf");
    // Dora hat schon einen Ordner mit dem Namen, den die Dateien bekämen, und eine Datei wie Ben.
    await steps.upload(clara, "Vertrag.pdf", "claras eigener");
    await steps.folder(clara, "Dateien von Ben Kurz");

    expect((await steps.transferTo(ada, ben.id, clara.id)).status).toBe(200);

    const top = await steps.children(clara);
    expect(top.map(({ name }) => name).sort()).toEqual([
      "Dateien von Ben Kurz",
      "Dateien von Ben Kurz (2)",
      "Vertrag.pdf",
    ]);
    const home = top.find(({ name }) => name === "Dateien von Ben Kurz (2)")?.id ?? "";
    expect((await steps.children(clara, home)).map(({ name, role }) => [name, role]).sort()).toEqual([
      ["Projekt", "owner"],
      ["Vertrag.pdf", "owner"],
    ]);
    // Alle Versionen mit ihrem Inhalt; der Autor, den es nicht mehr gibt, ist als solcher gekennzeichnet.
    expect(await steps.authors(clara, file.id)).toEqual([
      [3, { name: "Dora", token: false }],
      [2, { deleted: true, token: false }],
      [1, { deleted: true, token: false }],
    ]);
    expect(await (await steps.call(`/api/files/${file.id}/content?version=1`, clara)).text()).toBe("eins");
    // Doras Freigabe gilt weiter; Claras eigene fällt weg, die Datei gehört ihr jetzt.
    expect((await steps.save(dora, file.id, "vier")).status).toBe(200);
    expect(server.db.select().from(shares).where(eq(shares.userId, clara.id)).all()).toEqual([]);
    // Der Link gilt weiter und nennt, wem die Dateien jetzt gehören.
    expect(await steps.invitation(link)).toMatchObject({ nodeName: "Projekt", ownerName: "Clara" });
    // Der offene Vorgang läuft bei Clara weiter; das fertige PDF liegt neben dem Original.
    expect((await steps.sign(open.token)).status).toBe(200);
    expect((await steps.children(clara, home)).map(({ name }) => name)).toContain(
      "Vertrag (unterschrieben).pdf",
    );
    expect(await accountIds()).not.toContain(ben.id);
    expect(tablesNaming(server, ben.id)).toEqual([]);
  });

  it("hands over the trash too: it can still be restored", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const file = await steps.upload(ben, "Verworfen.txt", "doch wichtig");
    await steps.call(`/api/nodes/${file.id}/trash`, ben, { method: "POST" });
    expect((await steps.transferTo(ada, ben.id, clara.id)).status).toBe(200);
    expect((await steps.call(`/api/nodes/${file.id}/restore`, clara, { method: "POST" })).status).toBe(200);
    expect(await (await steps.call(`/api/files/${file.id}/content`, clara)).text()).toBe("doch wichtig");
  });

  it("keeps what others created in the account's folders, and leaves everyone else's files alone", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const dora = await steps.person("Dora");
    const team = await steps.folder(ben, "Team");
    await steps.share(ben, team.id, dora);
    const byDora = await steps.upload(dora, "Von Dora.txt", "dora", team.id);
    const own = await steps.upload(dora, "Eigenes.txt", "dora");
    await steps.transferTo(ada, ben.id, clara.id);
    expect(await (await steps.call(`/api/files/${byDora.id}/content`, dora)).text()).toBe("dora");
    expect(nodeSchema.parse(await (await steps.call(`/api/nodes/${own.id}`, dora)).json()).role).toBe(
      "owner",
    );
  });

  it("makes no folder when there is nothing to hand over, and copes with any name", async () => {
    const empty = await steps.person("Leer");
    const odd = await steps.person(`A/B: "C" \\ ${"x".repeat(400)}`);
    const clara = await steps.person("Clara");
    await steps.upload(odd, "Datei.txt", "x");
    expect((await steps.transferTo(ada, empty.id, clara.id)).status).toBe(200);
    expect(await steps.children(clara)).toEqual([]);
    expect((await steps.transferTo(ada, odd.id, clara.id)).status).toBe(200);
    const [folder] = await steps.children(clara);
    expect(folder?.name).toMatch(/^Dateien von A-B- -C- - x+$/);
    expect(folder?.name.length).toBeLessThanOrEqual(255);
  });

  it("numbers the folder at its end, also after a name with a dot", async () => {
    const clara = await steps.person("Clara");
    for (const name of ["Dr. Anna Berger", "Dr. Anna Berger"]) {
      const anna = await steps.person(name);
      await steps.upload(anna, "Datei.txt", "x");
      await steps.transferTo(ada, anna.id, clara.id);
    }
    expect((await steps.children(clara)).map(({ name }) => name).sort()).toEqual([
      "Dateien von Dr. Anna Berger",
      "Dateien von Dr. Anna Berger (2)",
    ]);
  });

  it("drops a share that still waited for the new owner's address", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const file = await steps.upload(ben, "Datei.txt", "x");
    const waiting = { nodeId: file.id, role: "edit" } as const;
    server.db
      .insert(pendingShares)
      .values([
        { ...waiting, email: clara.email },
        { ...waiting, email: "spaeter@example.org" },
      ])
      .run();
    await steps.transferTo(ada, ben.id, clara.id);
    const left = server.db.select().from(pendingShares).where(eq(pendingShares.nodeId, file.id)).all();
    expect(left.map(({ email }) => email)).toEqual(["spaeter@example.org"]);
  });

  it("names the folder in the admin's language", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    await steps.upload(ben, "File.txt", "x");
    await steps.call(`/api/admin/accounts/${ben.id}/delete`, ada, {
      ...json("POST", { files: { action: "transfer", to: clara.id } }),
      headers: { "accept-language": "en" },
    });
    expect((await steps.children(clara)).map(({ name }) => name)).toEqual(["Files of Ben"]);
  });

  it("refuses a recipient that is missing, locked or the account itself, and changes nothing", async () => {
    const ben = await steps.person("Ben");
    const locked = await steps.person("Gesperrt");
    await steps.upload(ben, "Datei.txt", "x");
    await steps.call(`/api/admin/accounts/${locked.id}/lock`, ada, json("PUT", { locked: true }));
    const before = dump(server);
    for (const to of ["gibt-es-nicht", locked.id, ben.id]) {
      const reply = await steps.transferTo(ada, ben.id, to);
      expect(reply.status).toBe(409);
      expect(await errorCode(reply)).toBe("transfer_target");
    }
    expect(dump(server)).toEqual(before);
  });
});

describe("deleting the files", () => {
  it("removes them for good with everything on them, then their bytes, and nothing of anyone else", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const team = await steps.folder(ben, "Team");
    const file = await steps.upload(ben, "Geheim.txt", `nur bei Ben ${ben.id}`, team.id);
    await steps.share(ben, team.id, clara);
    const link = await steps.invite(ben, team.id);
    const trashed = await steps.upload(ben, "Weg.txt", "weg");
    await steps.call(`/api/nodes/${trashed.id}/trash`, ben, { method: "POST" });
    const open = await steps.signatureRequest(ben, "Offen.pdf");
    const done = await steps.signatureRequest(ben, "Fertig.pdf");
    await steps.sign(done.token);
    // In einer Datei von Clara hat Ben gespeichert; sie bleibt, mit Bens Version.
    const claras = await steps.upload(clara, "Claras.txt", "eins");
    await steps.share(clara, claras.id, ben);
    await steps.save(ben, claras.id, "von Ben");
    const [version] = server.db.select().from(versions).where(eq(versions.fileId, file.id)).all();

    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);

    for (const id of [team.id, file.id, trashed.id, open.file.id, done.file.id])
      expect(nodeExists(id)).toBe(false);
    expect((await steps.call(`/api/sign/${open.token}`)).status).toBe(404);
    expect(await steps.invitation(link)).toBeNull();
    expect(await steps.authors(clara, claras.id)).toEqual([
      [2, { deleted: true, token: false }],
      [1, { name: "Clara", token: false }],
    ]);
    expect(await (await steps.call(`/api/files/${claras.id}/content`, clara)).text()).toBe("von Ben");
    expect(await (await steps.call("/api/shared", clara)).json()).toEqual([]);

    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    await collectBlobs(server.db, blobs, new Date(Date.now() + BLOB_GRACE_MS + 60_000));
    const left = (await blobs.list()).map(({ sha256 }) => sha256);
    expect(left).not.toContain(version?.sha256);
    expect(await (await steps.call(`/api/files/${claras.id}/content`, clara)).text()).toBe("von Ben");
  });

  it("deletes nothing when there is more than the dialog said", async () => {
    const ben = await steps.person("Ben");
    await steps.upload(ben, "Eins.txt", "1");
    const seen = await steps.contents(ada, ben.id);
    const later = await steps.upload(ben, "Zwei.txt", "2");
    const reply = await steps.remove(ada, ben.id, { action: "delete", seen });
    expect(reply.status).toBe(409);
    expect(await errorCode(reply)).toBe("account_changed");
    expect(nodeExists(later.id)).toBe(true);
    expect(await accountIds()).toContain(ben.id);
  });

  it("deletes nothing when only a request or someone's work came in, with as many files as before", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const { file } = await steps.signatureRequest(ben, "Vertrag.pdf");
    const text = await steps.upload(ben, "Text.txt", "ben");
    await steps.share(ben, text.id, clara);
    const changes: Array<() => Promise<Response> | Response> = [
      () => steps.save(clara, text.id, "clara"),
      () =>
        steps.call(
          `/api/files/${file.id}/signature-requests`,
          ben,
          json("POST", {
            signers: [
              {
                name: "Eva",
                email: "eva@example.org",
                fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }],
              },
            ],
            days: 7,
            version: file.version,
          }),
        ),
    ];
    for (const change of changes) {
      const seen = await steps.contents(ada, ben.id);
      expect((await change()).ok).toBe(true);
      expect((await steps.contents(ada, ben.id)).files).toBe(seen.files);
      const reply = await steps.remove(ada, ben.id, { action: "delete", seen });
      expect(await errorCode(reply)).toBe("account_changed");
      expect(nodeExists(text.id)).toBe(true);
    }
  });

  it("copes with folders deeper than SQLite follows a foreign key", async () => {
    const ben = await steps.person("Ben");
    const ids = Array.from({ length: 1200 }, () => crypto.randomUUID());
    server.db.transaction((tx) => {
      ids.forEach((id, level) => {
        tx.insert(nodes)
          .values({
            id,
            kind: "folder",
            ownerId: ben.id,
            parentId: ids[level - 1] ?? null,
            name: `Ebene ${level}`,
            nameKey: `ebene ${level}`,
          })
          .run();
      });
    });
    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);
    expect(nodeExists(ids.at(-1) ?? "")).toBe(false);
  });

  // Die App lässt das nicht zu (files/repository.ts ownerFor, updateNode); eine Löschung lässt sich
  // aber nicht zurückholen, und der Fremdschlüssel auf `parent_id` fragte nicht, wem es gehört.
  it("never takes a node of someone else with it, even one inside the account's folders", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const team = await steps.folder(ben, "Team");
    const file = await steps.upload(clara, "Claras.txt", "clara");
    server.db.update(nodes).set({ parentId: team.id }).where(eq(nodes.id, file.id)).run();
    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);
    expect((await steps.children(clara)).map(({ name }) => name)).toEqual(["Claras.txt"]);
  });
});

describe("what is left of the account", () => {
  it("is nothing: no session, token, share, link, reset link or row that names it", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const token = createToken(server.db, ben.id, { name: "MCP", scope: "write", days: null });
    const file = await steps.upload(clara, "Claras.txt", "x");
    await steps.share(clara, file.id, ben);
    expect(
      (await steps.call(`/api/admin/accounts/${ben.id}/reset-link`, ada, { method: "POST" })).status,
    ).toBe(201);
    expect(tablesNaming(server, ben.id)).toEqual(
      expect.arrayContaining([
        "session",
        "account",
        "access_tokens",
        "shares",
        "verification",
        "account_status",
      ]),
    );

    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);

    expect(tablesNaming(server, ben.id)).toEqual([]);
    expect(tablesNaming(server, ben.email)).toEqual([]);
    expect((await steps.call("/api/nodes?parent=root", ben)).status).toBe(401);
    const secret = (token as { token: string }).token;
    const byToken = await steps.call("/api/nodes?parent=root", undefined, {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(byToken.status).toBe(401);
    const again = await steps.call(
      "/api/auth/sign-in/email",
      undefined,
      json("POST", { email: ben.email, password: "geheim-genug" }),
    );
    expect(again.status).toBe(401);
  });

  it("is everything when a step fails: nothing is half deleted", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const team = await steps.folder(ben, "Team");
    await steps.share(ben, team.id, clara);
    await steps.invite(ben, team.id);
    await steps.signatureRequest(ben, "Offen.pdf", team.id);
    const seen = await steps.contents(ada, ben.id);
    // Der letzte Schritt scheitert: Alles davor muss zurück.
    server.db.run(sql`create trigger kaputt before delete on user begin select raise(abort, 'kaputt'); end`);
    try {
      const before = dump(server);
      expect((await steps.remove(ada, ben.id, { action: "delete", seen })).status).toBe(500);
      expect(dump(server)).toEqual(before);
      expect((await steps.transferTo(ada, ben.id, clara.id)).status).toBe(500);
      expect(dump(server)).toEqual(before);
    } finally {
      server.db.run(sql`drop trigger kaputt`);
    }
    expect((await steps.call("/api/nodes?parent=root", ben)).status).toBe(200);
  });
});

describe("the last admin", () => {
  const plan = { action: "transfer", to: "" } as const;
  const activeAdmins = () =>
    server.db
      .select()
      .from(accountStatus)
      .all()
      .filter(({ role, lockedAt }) => role === "admin" && !lockedAt).length;

  it("cannot delete themselves; with another admin they can", async () => {
    const seen = await steps.contents(ada, ada.id);
    const alone = await steps.remove(ada, ada.id, { action: "delete", seen });
    expect(alone.status).toBe(409);
    expect(await errorCode(alone)).toBe("last_admin");

    const second = await steps.person("Zweite");
    await makeAdmin(second.id);
    // Ein gesperrter Admin zählt nicht.
    await steps.call(`/api/admin/accounts/${second.id}/lock`, ada, json("PUT", { locked: true }));
    expect(await errorCode(await steps.remove(ada, ada.id, { action: "delete", seen }))).toBe("last_admin");
    await steps.call(`/api/admin/accounts/${second.id}/lock`, ada, json("PUT", { locked: false }));

    const third = await steps.person("Dritte");
    await makeAdmin(third.id);
    expect((await steps.transferTo(third, third.id, ada.id)).status).toBe(200);
    expect((await steps.call("/api/me", third)).status).toBe(401);
    await steps.call(`/api/admin/accounts/${second.id}/role`, ada, json("PUT", { role: "user" }));
  });

  it("stays when two admins delete each other or themselves at once", async () => {
    const one = await steps.person("Eins");
    const two = await steps.person("Zwei");
    await makeAdmin(one.id);
    await makeAdmin(two.id);
    const folderName = () => "Dateien";
    const by = (actor: string, target: string) =>
      deleteAccount(server.db, { actor, target, files: { ...plan, to: ada.id }, folderName });
    // Beide Anfragen haben requireAdmin schon hinter sich: Die Transaktion entscheidet.
    expect(by(one.id, two.id).ok).toBe(true);
    const late = by(two.id, one.id);
    expect(late.ok || late.error.code).toBe("admin_only");

    // Nur noch zwei Admins, Ada und Eins: Gehen beide zugleich, bleibt eine.
    const [first, second] = [
      deleteAccount(server.db, {
        actor: one.id,
        target: one.id,
        files: { ...plan, to: ada.id },
        folderName,
      }),
      deleteAccount(server.db, {
        actor: ada.id,
        target: ada.id,
        files: { action: "delete", seen: accountContentsSchema.parse(await steps.contents(ada, ada.id)) },
        folderName,
      }),
    ];
    expect(first.ok).toBe(true);
    expect(second.ok || second.error.code).toBe("last_admin");
    expect(activeAdmins()).toBe(1);
  });
});
