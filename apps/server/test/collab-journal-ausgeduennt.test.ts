import { nodeSchema, SESSION_SAVE_HEADER } from "@schreibzeug/files-api";
import { eq, lte } from "drizzle-orm";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHub, type Hub } from "../src/collab/hub";
import { createJournal } from "../src/collab/journal";
import { nodes, versions } from "../src/db/schema";
import { hasVersion, thinAfterSave } from "../src/files/thinning";
import { ok } from "../src/result";
import { startServer, type TestServer } from "./harness";
import { ANNA, change, last } from "./journal-harness";

/**
 * Ein Tab stand über einen Tag offen, und die Ausdünnung hat die Version gelöscht, an der seine
 * Sitzung begann (#142). Dann startet der Server neu: mit den echten Routen, dem Journal und dem Hub.
 */
const HOUR = 60 * 60 * 1000;
const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;

let server: TestServer;
let hub: Hub;
let cookie: string;

const startHub = () => {
  hub = createHub({
    journal: createJournal(server.db),
    hasVersion: hasVersion(server.db),
    access: async (id) => {
      const file = server.db.select().from(nodes).where(eq(nodes.id, id)).get();
      return file?.version ? { version: file.version, role: "edit" } : null;
    },
  });
};

/**
 * Ob die Ausdünnung die offene Sitzung kennt. Nein: So dünnte der Server aus, bevor er ihre Basisversion stehen
 * ließ, und so ist es, wenn sie beim Start nicht ins Budget passte (limits.ts `LOAD_BUDGET`).
 */
let isKnown = false;

/** Das Relay der Routen: immer der Hub nach dem letzten Neustart. */
const relay = {
  begin: (...args: Parameters<Hub["begin"]>) => hub.begin(...args),
  stored: (...args: Parameters<Hub["stored"]>) => hub.stored(...args),
  abandon: (...args: Parameters<Hub["abandon"]>) => hub.abandon(...args),
  mayReplace: (...args: Parameters<Hub["mayReplace"]>) => hub.mayReplace(...args),
  replaced: (...args: Parameters<Hub["replaced"]>) => hub.replaced(...args),
  session: (id: string) => (isKnown ? hub.session(id) : undefined),
} as Hub;

beforeEach(async () => {
  isKnown = false;
  server = await startServer({ collab: { hub: relay, upgradeWebSocket } });
  startHub();
  cookie = await server.signUp("Anna");
});
afterEach(() => server.stop());

const call = (path: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { cookie, ...init.headers } });

const open = async (id: string) => {
  const messages: Array<Record<string, unknown>> = [];
  const connection = await hub.open(id, ANNA, (message) => messages.push(message));
  const { baseVersion, key } = messages[0] as { baseVersion: number; key: string };
  return { connection: connection as string, messages, baseVersion, key };
};

/** Eine offene Sitzung an Version 1, die es nicht mehr gibt; Version 4 hält ihr ganzes Protokoll. */
const thinnedSession = async () => {
  const form = new FormData();
  form.set("file", new File(["v1"], "offen.txt", { type: "text/plain" }));
  const { id } = nodeSchema.parse(await (await call("/api/files", { method: "POST", body: form })).json());
  const tab = await open(id);
  hub.message(tab.connection, { type: "auth", user: { id: ANNA.id } });
  const save = async (index: number) => {
    hub.message(tab.connection, change([`c${index}`]));
    const headers = { [SESSION_SAVE_HEADER]: `1:${index}:${tab.key}` };
    const reply = await call(`/api/files/${id}/content`, { method: "PUT", body: `v${index + 1}`, headers });
    expect(reply.status).toBe(200);
  };
  await save(1);
  await save(2);
  // Beide in derselben Stunde, gut einen Tag her: Das nächste Speichern behält nur die neuere.
  const hour = Math.floor((Date.now() - 25 * HOUR) / HOUR) * HOUR;
  server.db
    .update(versions)
    .set({ createdAt: new Date(hour) })
    .where(lte(versions.number, 3))
    .run();
  await save(3);
  return { id, tab };
};

describe("ein Neustart, nachdem die Ausdünnung die Basisversion der Sitzung gelöscht hat", () => {
  it("lässt die ganz gespeicherte Datei öffnen, statt an der fehlenden Version zu warten", async () => {
    const { id } = await thinnedSession();
    startHub();
    const { baseVersion } = await open(id);
    const reply = await call(`/api/files/${id}/content?version=${baseVersion}`);
    expect([reply.status, await reply.text()]).toEqual([200, "v4"]);
  });

  it("wartet mit Ungespeichertem trotzdem: Nur seine Editoren haben es noch", async () => {
    const { id, tab } = await thinnedSession();
    hub.message(tab.connection, change(["c4"]));
    startHub();
    const back = await open(id);
    hub.message(back.connection, { type: "auth", user: { id: ANNA.id }, sessionId: tab.connection });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    expect(hub.session(id)?.changes).toHaveLength(4);
  });
});

it("die Basisversion bleibt nach einem Neustart, solange die Sitzung auf ihre Editoren wartet", async () => {
  isKnown = true;
  const { id, tab } = await thinnedSession();
  startHub();
  const versionsLeft = () =>
    server.db
      .select()
      .from(versions)
      .where(eq(versions.fileId, id))
      .all()
      .map(({ number }) => number);
  const baseVersion = (fileId: string) => hub.session(fileId)?.baseVersion;
  thinAfterSave({ db: server.db, versionPolicy: "thin", baseVersion })(ok({ node: { id } }));
  expect(hub.session(id)?.key).toBe(tab.key);
  expect(versionsLeft()).toEqual([1, 3, 4]);
  // Von außen gespeichert, während niemand da ist: Die Sitzung ist zu Ende, und niemand öffnet mehr Version 1.
  expect((await call(`/api/files/${id}/content`, { method: "PUT", body: "v5" })).status).toBe(200);
  expect(hub.session(id)).toBeUndefined();
  expect(versionsLeft()).toEqual([3, 4, 5]);
});
