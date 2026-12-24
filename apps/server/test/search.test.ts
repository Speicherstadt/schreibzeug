import { Database as SQLite } from "bun:sqlite";
import {
  folderListingSchema,
  nodeSchema,
  SEARCH_LIMIT,
  type SearchResult,
  searchResultSchema,
} from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { startServer, type TestServer } from "./harness";

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

const call = (path: string, cookie: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { cookie, ...init.headers } });

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const createFolder = async (cookie: string, name: string, parentId: string | null = null) =>
  nodeSchema.parse(await (await call("/api/folders", cookie, json("POST", { name, parentId }))).json());

const share = (cookie: string, id: string, email: string, role: "edit" | "view") =>
  call(`/api/nodes/${id}/shares`, cookie, json("PUT", { email, role }));

const search = async (cookie: string, q: string): Promise<SearchResult[]> =>
  z.array(searchResultSchema).parse(await (await call(`/api/search?q=${q}`, cookie)).json());

/** Drei Ordner ineinander, der oberste zuerst. */
const nested = async (cookie: string, [top, middle, inner]: [string, string, string]) => {
  const first = await createFolder(cookie, top);
  const second = await createFolder(cookie, middle, first.id);
  return [first, second, await createFolder(cookie, inner, second.id)] as const;
};

/** Die Anweisungen, die SQLite während `run` vorbereitet hat, die Sitzungsprüfung eingeschlossen. */
const queriesOf = async (run: () => Promise<unknown>): Promise<string[]> => {
  const spies = [vi.spyOn(SQLite.prototype, "prepare"), vi.spyOn(SQLite.prototype, "query")];
  await run();
  const queries = spies.flatMap((spy) => spy.mock.calls.map(([text]) => String(text)));
  for (const spy of spies) spy.mockRestore();
  return queries;
};

const countQueries = async (run: () => Promise<unknown>): Promise<number> => (await queriesOf(run)).length;

describe("search", () => {
  it("asks the database as often for many hits as for one", async () => {
    const owner = await server.signUp("QOwner");
    const guest = await server.signUp("QGuest");
    const [top, , inner] = await nested(owner, ["Eins", "Zwei", "Drei"]);
    await share(owner, top.id, "qguest@example.org", "view");
    await createFolder(owner, "Einzeln", inner.id);
    for (let index = 0; index <= SEARCH_LIMIT; index++) {
      await createFolder(owner, `Bericht ${index}`, inner.id);
    }
    for (const person of [owner, guest]) {
      expect(await search(person, "bericht")).toHaveLength(SEARCH_LIMIT + 1);
      const one = await countQueries(() => search(person, "einzeln"));
      expect(one).toBeGreaterThan(0);
      expect(await countQueries(() => search(person, "bericht"))).toBe(one);
    }
  });

  // Ein Platzhalter je Ordner stieße bei vielen tiefen Bäumen an SQLITE_MAX_VARIABLE_NUMBER.
  it("asks the same for a hit deep down as for one at the top", async () => {
    const owner = await server.signUp("TOwner");
    const guest = await server.signUp("TGuest");
    const [top, , inner] = await nested(owner, ["Erster", "Zweiter", "Dritter"]);
    await share(owner, top.id, "tguest@example.org", "view");
    await createFolder(owner, "Flach", top.id);
    await createFolder(owner, "Tief", inner.id);
    for (const person of [owner, guest]) {
      expect((await search(person, "tief")).map(({ path }) => path)).toEqual([
        ["Erster", "Zweiter", "Dritter"],
      ]);
      expect(await queriesOf(() => search(person, "tief"))).toEqual(
        await queriesOf(() => search(person, "flach")),
      );
    }
  });

  it("shows nothing of what a folder further up is shared with someone else for", async () => {
    const owner = await server.signUp("UOwner");
    const guest = await server.signUp("UGuest");
    const other = await server.signUp("UOther");
    const [top, middle, inner] = await nested(owner, ["Geheim", "Projekt", "Ablage"]);
    await createFolder(owner, "Fund", inner.id);
    await share(owner, top.id, "uother@example.org", "edit");
    await share(owner, middle.id, "uguest@example.org", "view");
    const seen = async (cookie: string) =>
      (await search(cookie, "fund")).map(({ role, path }) => ({ role, path }));
    expect(await seen(guest)).toEqual([{ role: "view", path: ["Projekt", "Ablage"] }]);
    expect(await seen(other)).toEqual([{ role: "edit", path: ["Geheim", "Projekt", "Ablage"] }]);
  });

  it("gives every hit the role and the path the folders themselves show", async () => {
    const owner = await server.signUp("ROwner");
    const guest = await server.signUp("RGuest");
    const [top, middle, inner] = await nested(owner, ["Oben", "Mitte", "Innen"]);
    for (const [index, parent] of [null, top.id, middle.id, inner.id].entries()) {
      await createFolder(owner, `Treffer ${index}`, parent);
    }
    await createFolder(guest, "Treffer eigener");
    // Weiter unten erst mehr, dann weniger Rechte: Es gilt immer das stärkste auf dem Weg.
    await share(owner, middle.id, "rguest@example.org", "edit");
    await share(owner, inner.id, "rguest@example.org", "view");
    const single = await createFolder(owner, "Treffer einzeln geteilt", top.id);
    await share(owner, single.id, "rguest@example.org", "view");

    const found = await search(guest, "treffer");
    expect(found.map(({ name, role, path }) => `${path.join("/")}|${name}|${role}`).sort()).toEqual([
      "Mitte/Innen|Treffer 3|edit",
      "Mitte|Treffer 2|edit",
      "|Treffer eigener|owner",
      "|Treffer einzeln geteilt|view",
    ]);
    for (const person of [owner, guest]) {
      for (const hit of await search(person, "treffer")) {
        expect(hit.role).toBe(
          nodeSchema.parse(await (await call(`/api/nodes/${hit.id}`, person)).json()).role,
        );
        const folder = await call(`/api/nodes?parent=${hit.id}`, person);
        const { path } = folderListingSchema.parse(await folder.json());
        expect([...hit.path, hit.name]).toEqual(path.map(({ name }) => name));
      }
    }
  });
});
