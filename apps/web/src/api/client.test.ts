import { runInNewContext } from "node:vm";
import { folderListingSchema, nodeSchema } from "@schreibzeug/files-api";
import { afterEach, describe, expect, it, vi } from "vitest";
import { overwriteGetLocale } from "../paraglide/runtime";
import {
  createApiClient,
  expectBytes,
  expectJson,
  expectOk,
  failureHere,
  isApiFailure,
  messageOf,
  ownFailure,
} from "./client";

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const node = {
  id: "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11",
  parentId: null,
  kind: "file",
  name: "Brief.docx",
  mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  size: 10,
  version: 1,
  createdAt: "2026-10-23T14:00:00.000Z",
  updatedAt: "2026-10-23T14:00:00.000Z",
  trashedAt: null,
  role: "owner",
};

describe("expectJson", () => {
  it("returns a body that matches the schema", async () => {
    expect(await expectJson(reply(200, node), nodeSchema)).toEqual(node);
  });

  it("refuses a body that does not, so drift between server and client is loud", async () => {
    await expect(expectJson(reply(200, { ...node, kind: "link" }), nodeSchema)).rejects.toThrow();
  });

  it("turns the server's error into an ApiFailure with its kind and message", async () => {
    const error = await expectJson(
      reply(409, { error: { kind: "name_taken", message: "Name vergeben." } }),
      nodeSchema,
    ).catch((caught: unknown) => caught);
    expect(isApiFailure(error)).toBe(true);
    expect(error).toMatchObject({ status: 409, error: { kind: "name_taken" } });
    expect(messageOf(error)).toBe("Name vergeben.");
  });

  it("explains a reply that is no API error at all", async () => {
    const error = await expectJson(
      Promise.resolve(new Response("Bad Gateway", { status: 502 })),
      nodeSchema,
    ).catch((caught: unknown) => caught);
    expect(messageOf(error)).toBe("Der Server antwortet nicht wie erwartet (HTTP 502).");
  });

  it("takes the schema that fits the route's reply, and no other (checked by tsc)", () => {
    const api = createApiClient("http://localhost");
    const typed = () => [
      expectJson(api.nodes[":id"].$get({ param: { id: node.id } }), nodeSchema),
      expectJson(api.nodes.$get({ query: { parent: "root" } }), folderListingSchema),
      // @ts-expect-error GET /nodes/:id answers with a node, not a folder's listing
      expectJson(api.nodes[":id"].$get({ param: { id: node.id } }), folderListingSchema),
      // @ts-expect-error GET /recent answers with a list of nodes, not one
      expectJson(api.recent.$get(), nodeSchema),
    ];
    expect(typed).toBeTypeOf("function");
  });
});

describe("expectBytes", () => {
  it("returns the bytes of a successful reply", async () => {
    const bytes = await expectBytes(Promise.resolve(new Response(new Uint8Array([1, 2, 3]))));
    expect([...bytes]).toEqual([1, 2, 3]);
  });
});

describe("messageOf", () => {
  afterEach(() => overwriteGetLocale(() => "de"));

  const failed = (error: Record<string, unknown>) =>
    expectOk(reply(409, { error })).catch((caught: unknown) => caught);

  it("says the server is unreachable when fetch itself failed", () => {
    expect(messageOf(new TypeError("Failed to fetch"))).toBe("Der Server ist nicht erreichbar.");
  });

  it("says what the app itself found, but never the raw text of an unexpected error", () => {
    expect(messageOf(ownFailure("Die Änderungen ließen sich nicht speichern."))).toBe(
      "Die Änderungen ließen sich nicht speichern.",
    );
    const drifted = nodeSchema.safeParse({ ...node, version: "4" }).error;
    for (const technical of [drifted, new Error("The converter returned nothing."), "x", undefined])
      expect(messageOf(technical)).toBe("Der Server ist nicht erreichbar.");
  });

  it("says an error the server names by its code in the interface's language", async () => {
    overwriteGetLocale(() => "en");
    const error = await failed({
      kind: "name_taken",
      code: "name_taken",
      message: "In diesem Ordner gibt es schon etwas mit diesem Namen.",
    });
    expect(messageOf(error)).toBe("There is already something with this name in this folder.");
    expect((error as Error).message).toBe("There is already something with this name in this folder.");
    expect(error).toMatchObject({
      error: { message: "In diesem Ordner gibt es schon etwas mit diesem Namen." },
    });
  });

  it("says a refusal of the PDF signing in the interface's language too", async () => {
    overwriteGetLocale(() => "en");
    const error = await failed({
      kind: "invalid",
      code: "page_missing",
      message: "Ein Feld liegt auf einer Seite, die das PDF nicht hat.",
    });
    expect(messageOf(error)).toBe("A field is on a page the PDF does not have.");
  });

  it("says why only the PDF went to the archive, with the reason in the interface's language", async () => {
    overwriteGetLocale(() => "en");
    const error = await failed({
      kind: "upstream_refused",
      code: "archive_partly",
      message: "Das PDF liegt im Archiv, das Original nicht: Das Archiv hat …",
      cause: { code: "archive_refused", message: "Das Archiv hat …" },
    });
    expect(messageOf(error)).toBe(
      "The PDF is in the archive, the original is not: The archive refused this server’s access. The administrator needs to check the key for the archive.",
    );
  });

  it("passes the server's message on for an error without a code, or with one it does not know", async () => {
    overwriteGetLocale(() => "en");
    expect(messageOf(await failed({ kind: "invalid", message: "Nichts zu ändern." }))).toBe(
      "Nichts zu ändern.",
    );
    const newer = await failed({ kind: "conflict", code: "from_a_newer_server", message: "Neu." });
    expect(messageOf(newer)).toBe("Neu.");
    expect((newer as Error).message).toBe("Neu.");
  });
});

describe("failureHere", () => {
  const said = (error: unknown) => messageOf(failureHere(error, "Das PDF ließ sich nicht erstellen."));

  it("names the step that failed here, but not over an answer of the server or a missing one", async () => {
    expect(said(new Error("The converter returned nothing."))).toBe("Das PDF ließ sich nicht erstellen.");
    expect(said(undefined)).toBe("Das PDF ließ sich nicht erstellen.");
    expect(said(ownFailure("Nicht gespeichert."))).toBe("Nicht gespeichert.");
    const refused = await expectOk(
      reply(409, { error: { kind: "conflict", message: "Inzwischen geändert." } }),
    ).catch((error: unknown) => error);
    expect(said(refused)).toBe("Inzwischen geändert.");
    // Was aus dem Rahmen der Engine kommt, ist hier keine Instanz von `Error`.
    const inFrame = (code: string): unknown => runInNewContext(code);
    const fromFrame = inFrame('new TypeError("Failed to fetch")');
    expect(fromFrame instanceof Error).toBe(false);
    expect(said(inFrame('new Error("x2t stopped")'))).toBe("Das PDF ließ sich nicht erstellen.");
    // So sagen es Chromium, Firefox und Safari, bei `fetch` und beim Nachladen eines Moduls.
    const words = [
      "Failed to fetch",
      "NetworkError when attempting to fetch resource.",
      "Load failed",
      "Failed to fetch dynamically imported module: https://example.org/a.js",
      "error loading dynamically imported module: https://example.org/a.js",
      "Importing a module script failed.",
      // So sagt es Vite, wenn zu einem Modul nur die Stile fehlen.
      "Unable to preload CSS for /assets/text-page-BqX1.css",
    ];
    // Aus einem Worker kommt nur der Text, als Zeichenkette oder in einem neuen `Error`.
    const fromWorkers = [
      "TypeError: Failed to fetch",
      new Error("Failed to fetch"),
      new Error(
        "Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at '/x2t.js' failed to load.",
      ),
      "NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script failed to load.",
      new Error(
        "WorkerGlobalScope.importScripts: Failed to load worker script at /x2t.js (nsresult = 0x804b000d)",
      ),
      new Error("x2t.wasm could not be loaded from /x2t/x2t.wasm (503 text/plain)"),
      // Reißt die Verbindung mitten in den 35 MB ab (gemessen in Chromium).
      new Error("WebAssembly compilation aborted: Network error: Response body loading was aborted"),
      "Error: Network error while fetching /ocr/deu.traineddata.gz. Response code: 503",
    ];
    for (const unanswered of [fromFrame, ...words.map((text) => new TypeError(text)), ...fromWorkers])
      expect(said(unanswered)).toBe("Der Server ist nicht erreichbar.");
    // Ein Programmfehler ist auch ein TypeError, hat aber mit dem Server nichts zu tun.
    const bug = new TypeError("Cannot read properties of null (reading 'load')");
    expect(said(bug)).toBe("Das PDF ließ sich nicht erstellen.");
  });

  it("does not say that a server cannot be reached that answered the worker with an error", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const answers = [
      [new Error("x2t.wasm could not be loaded from https://example.org/x2t/x2t.wasm (500 text/plain)"), 500],
      // So sieht es aus, wenn statt der Datei die Startseite kommt; was x2t noch schrieb, hängt dahinter.
      [new Error("x2t.wasm could not be loaded from /x2t/x2t.wasm (200 text/html): warning (404 x)"), 200],
      ["Error: Network error while fetching /ocr/deu.traineddata.gz. Response code: 404", 404],
    ] as const;
    for (const [error, status] of answers) {
      expect(said(error)).toBe(`Der Server antwortet nicht wie erwartet (HTTP ${status}).`);
      expect(logged).toHaveBeenLastCalledWith(error);
    }
    logged.mockRestore();
  });
});

describe("createApiClient", () => {
  afterEach(() => {
    overwriteGetLocale(() => "de");
    vi.unstubAllGlobals();
  });

  it("asks for the interface's language, so the server names a copy in it", async () => {
    overwriteGetLocale(() => "en");
    const sent: Request[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Request(input, init));
      return Response.json(node, { status: 201 });
    });
    await createApiClient("http://localhost").files[":id"].copy.$post({ param: { id: node.id } });
    expect(sent[0]?.headers.get("accept-language")).toBe("en");
  });
});
