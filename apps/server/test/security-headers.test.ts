import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunWebSocket } from "@hono/bun";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { API_POLICY, appPolicy, ENGINE_INLINE_SCRIPTS, securityHeaders } from "../src/security-headers";
import { webRoutes } from "../src/web";

const EMBED_ORIGIN = "https://kontext.example.org";
const FRAME_PAGES = join(import.meta.dirname, "../../../engine/frame/editor");

let folder: string;
let site: Hono;

/** Die Direktiven einer Policy nach Namen: "script-src 'self'" → { "script-src": ["'self'"] }. */
const directives = (policy: string | null): Record<string, string[]> =>
  Object.fromEntries(
    (policy ?? "").split(";").map((directive) => {
      const [name = "", ...values] = directive.trim().split(/\s+/);
      return [name, values];
    }),
  );

/** Die Hashes der Inline-Skripte einer Seite, wie eine Policy sie nennt. */
const inlineScriptHashes = (html: string): string[] =>
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, body]) =>
      `'sha256-${createHash("sha256")
        .update(body ?? "")
        .digest("base64")}'`,
  );

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "schreibzeug-headers-"));
  await mkdir(join(folder, "engine", "0123abcd", "frame", "x2t"), { recursive: true });
  await writeFile(join(folder, "index.html"), "<!doctype html><title>Schreibzeug</title>");
  for (const editor of ["word", "cell", "slide", "pdf"]) {
    const page = join(folder, "engine", "0123abcd", "frame", "editor", editor, "main");
    await mkdir(page, { recursive: true });
    await writeFile(join(page, "index.html"), "<!doctype html>");
  }
  await writeFile(join(folder, "engine", "0123abcd", "frame", "x2t", "worker.js"), "importScripts();");
  const api = new Hono().basePath("/api").get("/health", (c) => c.json({ ok: true }));
  // Wie main.ts den Server zusammensetzt.
  site = new Hono()
    .use(securityHeaders())
    .route("/", api)
    .route("/", webRoutes(folder, { embedOrigin: EMBED_ORIGIN }));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe("the app's Content-Security-Policy", () => {
  const pages = {
    app: "/",
    "a route of the app": "/edit/8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11",
    "the page for signing": "/sign/AbCdEf0123456789AbCdEf0123456789",
    "the PDF editor's frame": "/engine/0123abcd/frame/editor/pdf/main/index.html",
    "the converter's worker": "/engine/0123abcd/frame/x2t/worker.js",
    "a frame page that is not there": "/engine/0123abcd/frame/editor/word/main/index.html/x",
  };

  for (const [name, path] of Object.entries(pages)) {
    it(`guards ${name}`, async () => {
      const response = await site.request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toBe(appPolicy({ embedOrigin: EMBED_ORIGIN }));
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("same-origin");
    });
  }

  // Aufträge eines Assistenten laufen als Builder-Skript, das sdkjs mit eval ausführt
  // (MCP, e2e/mcp-edit.spec.ts).
  for (const editor of ["word", "cell", "slide"]) {
    it(`lets the ${editor} editor's frame run the assistant's builder scripts, and only it`, async () => {
      const response = await site.request(`/engine/0123abcd/frame/editor/${editor}/main/index.html`);
      expect(response.status).toBe(200);
      const policy = response.headers.get("content-security-policy");
      expect(directives(policy)["script-src"]).toEqual([
        "'self'",
        "'wasm-unsafe-eval'",
        "'unsafe-eval'",
        ...ENGINE_INLINE_SCRIPTS,
      ]);
      expect({ ...directives(policy), "script-src": [] }).toEqual({
        ...directives(appPolicy({ embedOrigin: EMBED_ORIGIN })),
        "script-src": [],
      });
    });
  }

  it("runs scripts only from the server and the engine's own inline scripts, and no plugins", () => {
    const policy = directives(appPolicy());
    expect(policy["default-src"]).toEqual(["'self'"]);
    expect(policy["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'", ...ENGINE_INLINE_SCRIPTS]);
    expect(policy["object-src"]).toEqual(["'none'"]);
    expect(policy["base-uri"]).toEqual(["'self'"]);
    expect(policy["form-action"]).toEqual(["'self'"]);
    expect(policy["frame-ancestors"]).toEqual(["'self'"]);
    expect(directives(appPolicy({ embedOrigin: EMBED_ORIGIN }))["frame-ancestors"]).toEqual([
      "'self'",
      EMBED_ORIGIN,
    ]);
  });

  it("allows exactly the inline scripts of the engine's frame pages", async () => {
    const editors = await readdir(FRAME_PAGES, { withFileTypes: true });
    const pages = editors.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(pages.sort()).toEqual(["cell", "pdf", "slide", "word"]);
    const hashes = await Promise.all(
      pages.map(async (editor) =>
        inlineScriptHashes(await readFile(join(FRAME_PAGES, editor, "main", "index.html"), "utf8")),
      ),
    );
    expect(new Set(hashes.flat())).toEqual(new Set(ENGINE_INLINE_SCRIPTS));
  });

  it("lets the browser ask for a frame page each time, and answers 304 with the current policy", async () => {
    const path = "/engine/0123abcd/frame/editor/word/main/index.html";
    const page = await site.request(path);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const etag = page.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    const again = await site.request(path, { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(directives(again.headers.get("content-security-policy"))["frame-ancestors"]).toEqual([
      "'self'",
      EMBED_ORIGIN,
    ]);
  });

  it("guards an answer of 304 the same way", async () => {
    const page = await site.request("/");
    const again = await site.request("/", { headers: { "if-none-match": page.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);
    expect(again.headers.get("content-security-policy")).toBe(appPolicy({ embedOrigin: EMBED_ORIGIN }));
    expect(again.headers.get("referrer-policy")).toBe("same-origin");
  });
});

describe("the API's headers", () => {
  for (const path of ["/api/health", "/api/missing"]) {
    it(`let nothing load, run or frame ${path}`, async () => {
      const response = await site.request(path);
      expect(response.headers.get("content-security-policy")).toBe(API_POLICY);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("same-origin");
    });
  }

  // Was zählt, ist die Antwort: Ein Header in der Anfrage nimmt einer gewöhnlichen Antwort nichts.
  it("guards an answer to a request that only asks for an upgrade", async () => {
    const answer = await site.request("/api/health", { headers: { upgrade: "websocket" } });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-security-policy")).toBe(API_POLICY);
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("referrer-policy")).toBe("same-origin");
  });

  // Wie main.ts: @hono/bun übernimmt die Verbindung in server.upgrade und gibt eine Platzhalter-
  // Antwort zurück, die Bun verwirft; die Header darauf stören den Socket nicht.
  it("lets a WebSocket through, as Bun upgrades it", async () => {
    const { upgradeWebSocket, websocket } = createBunWebSocket();
    const sockets = new Hono().use(securityHeaders()).get(
      "/api/collab/x",
      upgradeWebSocket(() => ({ onMessage: (event, ws) => ws.send(`echo ${event.data}`) })),
    );
    const server = Bun.serve({ port: 0, fetch: sockets.fetch, websocket });
    try {
      const socket = new WebSocket(`ws://localhost:${server.port}/api/collab/x`);
      const answer = new Promise<string>((resolve, reject) => {
        socket.addEventListener("message", (event) => resolve(String(event.data)));
        socket.addEventListener("error", () => reject(new Error("the socket failed")));
      });
      await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
      socket.send("hallo");
      expect(await answer).toBe("echo hallo");
      socket.close();
    } finally {
      await server.stop(true);
    }
  });
});
