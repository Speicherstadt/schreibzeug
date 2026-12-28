import { nodeSchema, SESSION_SAVE_HEADER, versionSchema } from "@schreibzeug/files-api";
import { and, eq, lte } from "drizzle-orm";
import type { UpgradeWebSocket } from "hono/ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import type { Database } from "../src/db/database";
import { versions } from "../src/db/schema";
import { roleOf } from "../src/files/access";
import { startServer, type TestServer } from "./harness";

const HOUR = 60 * 60 * 1000;

/**
 * Das Beispiel aus #142: Eine Sitzung beginnt an v7 und speichert v8 und v9 in derselben Stunde,
 * der Tab bleibt offen, 25 Stunden später kommt v10. Wer dann beitritt, lädt v7 (docs/internals/collaboration-protocol.md,
 * „Joining a session“).
 */
describe("thinning a file with an open session", () => {
  let server: TestServer;
  let db: Database;
  let anna: string;
  // Das Relay, wie main.ts es baut, über der Datenbank des Testservers.
  const hub = createHub({
    access: async (fileId, userId) => {
      const found = roleOf(db, userId, fileId);
      return found?.node.kind === "file" && found.node.version !== null
        ? { version: found.node.version, role: found.role }
        : null;
    },
  });
  const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;

  beforeAll(async () => {
    server = await startServer({ collab: { hub, upgradeWebSocket } });
    db = server.db;
    anna = await server.signUp("Anna");
  });
  afterAll(() => server?.stop());

  const call = (path: string, init: RequestInit = {}) =>
    server.app.request(path, { ...init, headers: { cookie: anna, ...init.headers } });

  const save = async (id: string, text: string, headers: Record<string, string> = {}) => {
    const reply = await call(`/api/files/${id}/content`, { method: "PUT", body: text, headers });
    expect(reply.status, await reply.clone().text()).toBe(200);
  };

  const numbers = async (id: string) =>
    versionSchema
      .array()
      .parse(await (await call(`/api/files/${id}/versions`)).json())
      .map(({ number }) => number);

  /** Was jemand bekommt, der die Version lädt. */
  const load = async (id: string, number: number) => {
    const reply = await call(`/api/files/${id}/content?version=${number}`);
    return reply.status === 200 ? await reply.text() : reply.status;
  };

  /** Eine Datei, deren neueste Version v7 ist. */
  const fileAtV7 = async (name: string) => {
    const form = new FormData();
    form.set("file", new File(["v1"], name, { type: "text/plain" }));
    const file = nodeSchema.parse(await (await call("/api/files", { method: "POST", body: form })).json());
    for (const number of [2, 3, 4, 5, 6, 7]) await save(file.id, `v${number}`);
    return file.id;
  };

  /** Annas Konto, aus der Datei, die sie angelegt hat. */
  const annaId = (fileId: string) => {
    const [version] = db.select().from(versions).where(eq(versions.fileId, fileId)).all();
    if (!version?.authorId) throw new Error("no author");
    return version.authorId;
  };

  /** Annas Editor tritt der Sitzung der Datei bei (oder beginnt sie). */
  const join = async (fileId: string) => {
    const messages: Array<Record<string, unknown>> = [];
    const id = await hub.open(fileId, { id: annaId(fileId), name: "Anna" }, (message) =>
      messages.push(message),
    );
    if (!id) throw new Error("no access");
    const { baseVersion, key } = messages[0] as { baseVersion: number; key: string };
    return { id, baseVersion, header: { [SESSION_SAVE_HEADER]: `${baseVersion}:0:${key}` } };
  };

  /** Alle Versionen bis `newest` lägen in derselben Stunde, gut 24 Stunden zurück. */
  const dayPasses = (fileId: string, newest: number) => {
    const hour = Math.floor((Date.now() - 25 * HOUR) / HOUR) * HOUR;
    db.update(versions)
      .set({ createdAt: new Date(hour + HOUR / 2) })
      .where(and(eq(versions.fileId, fileId), lte(versions.number, newest)))
      .run();
  };

  it("keeps the version the session began at, for whoever joins later", async () => {
    const file = await fileAtV7("Offen.txt");
    const tab = await join(file);
    expect(tab.baseVersion).toBe(7);
    await save(file, "v8", tab.header);
    await save(file, "v9", tab.header);
    dayPasses(file, 9);
    await save(file, "v10", tab.header);

    const late = await join(file);
    expect(late.baseVersion).toBe(7);
    expect(await load(file, late.baseVersion)).toBe("v7");
    expect(await numbers(file)).toEqual([10, 9, 7]);

    hub.close(late.id);
    hub.close(tab.id);
  });

  it("thins it out like any other with the next save once the session has ended", async () => {
    const file = await fileAtV7("Beendet.txt");
    const tab = await join(file);
    await save(file, "v8", tab.header);
    await save(file, "v9", tab.header);
    dayPasses(file, 9);
    await save(file, "v10", tab.header);

    hub.close(tab.id);
    expect(hub.session(file)).toBeUndefined();
    expect(await load(file, 7)).toBe("v7"); // das Ende selbst löscht nichts
    await save(file, "v11");
    expect(await numbers(file)).toEqual([11, 10, 9]);
  });

  it("keeps it while the session waits for someone, with nobody connected", async () => {
    const file = await fileAtV7("Wartet.txt");
    const tab = await join(file);
    hub.message(tab.id, { type: "auth", user: { id: annaId(file) } });
    hub.message(tab.id, {
      type: "saveChanges",
      changes: JSON.stringify(["c1"]),
      startSaveChanges: true,
      endSaveChanges: true,
    });
    await save(file, "v8", tab.header);
    dayPasses(file, 8);
    // Die Verbindung reißt ab, c1 steht noch in keiner Version; danach kommt ein Speichern an.
    hub.close(tab.id);
    await save(file, "v9", tab.header);

    const late = await join(file);
    expect(late.baseVersion).toBe(7);
    expect(await load(file, 7)).toBe("v7");
    hub.close(late.id);
  });

  it("thins a file without a session as before, whatever is open elsewhere", async () => {
    const other = await fileAtV7("Andere.txt");
    const tab = await join(other);
    const file = await fileAtV7("Ohne.txt");
    await save(file, "v8");
    await save(file, "v9");
    dayPasses(file, 9);
    await save(file, "v10");
    expect(await numbers(file)).toEqual([10, 9]);
    hub.close(tab.id);
  });
});
