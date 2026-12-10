import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { cp } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { appPolicy } from "@schreibzeug/server/security-headers";
import type { Plugin } from "vite";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
};

/** Resolves a request path inside the engine folder, or null when it points elsewhere. */
export const resolveEnginePath = (root: string, requestPath: string): string | null => {
  const decoded = decodeURIComponent(requestPath.split("?")[0] ?? "");
  const file = normalize(join(root, decoded));
  return file === root || file.startsWith(root + sep) ? file : null;
};

/**
 * Die Content-Security-Policy, die der Server den Seiten und Workern der Engine schickt
 * (apps/server/src/security-headers.ts), ohne die Seite, die einbettet (SCHREIBZEUG_EMBED_ORIGIN):
 * Die steht erst zur Laufzeit fest und betrifft nur die HTML-Seiten der Frames, die der Browser
 * jedes Mal neu erfragt (apps/server/src/web.ts cacheControlOf). Die id hält die Policy der Worker
 * und Skripte aktuell, die er ein Jahr behält.
 */
export const enginePolicies = (): string => [appPolicy(), appPolicy({ builderFrame: true })].join("\n");

/**
 * Der Name der vorbereiteten Engine: ein Hash aus dem Stempel von engine:prepare (engine/scripts/
 * prepare.ts: Release, Skripte, Frame-Seiten) und der Policy ihrer Frames, "dev" vor dem ersten
 * Lauf. Mit der Policy, weil Browser jede Datei unter /engine/<id>/ samt Headern für immer behalten
 * (apps/server/src/web.ts cacheControlOf): Eine neue Policy kommt nur unter einem neuen Namen an,
 * sonst liefe die Frame-Seite aus dem Cache unter der alten.
 */
export const engineId = (engineDist: string, policies = enginePolicies()): string => {
  const stamp = join(engineDist, ".version");
  if (!existsSync(stamp)) return "dev";
  return createHash("sha256")
    .update(readFileSync(stamp, "utf8").trim())
    .update("\n")
    .update(policies)
    .digest("hex")
    .slice(0, 12);
};

/** A request path without the engine's name in front, which dev and preview take with or without. */
export const withoutEngineId = (requestPath: string, id: string): string =>
  requestPath.startsWith(`/${id}/`) ? requestPath.slice(id.length + 1) : requestPath;

const serve =
  (root: string, id: string) =>
  (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const file = resolveEnginePath(root, withoutEngineId(req.url ?? "/", id));
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      next();
      return;
    }
    // Font files from allfontsgen have no extension; sdkjs reads them as binary.
    res.setHeader("Content-Type", contentTypes[extname(file)] ?? "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=3600");
    createReadStream(file).pipe(res);
  };

/** A path of the app under Vite's `base` ("/" or "/demo/"): "/engine" → "/demo/engine". */
export const underBase = (viteBase: string | undefined, path: string): string =>
  `${(viteBase ?? "/").replace(/\/$/, "")}${path}`;

/**
 * Serves engine/dist at /engine in dev and preview and copies it into the build. The engine is
 * prepared by `bun run engine:prepare`; it is far too large for the module graph.
 *
 * The build puts it in a folder named after the prepared engine, /engine/<id>/, and the app loads
 * it from there (`import.meta.env.ENGINE_PATH`). A new engine gets a new name, so the server can let
 * browsers keep every engine file for good (apps/server/src/web.ts cacheControlOf).
 */
export const enginePlugin = (engineDist: string, base = "/engine"): Plugin => {
  const root = resolve(engineDist);
  const id = engineId(root);
  let outDir = "dist";
  return {
    name: "schreibzeug-engine",
    config: (config) => ({
      define: { "import.meta.env.ENGINE_PATH": JSON.stringify(underBase(config.base, `${base}/${id}`)) },
    }),
    configResolved: (config) => {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer: (server) => {
      server.middlewares.use(underBase(server.config.base, base), serve(root, id));
    },
    configurePreviewServer: (server) => {
      server.middlewares.use(underBase(server.config.base, base), serve(root, id));
    },
    closeBundle: async () => {
      if (existsSync(root)) await cp(root, join(outDir, base, id), { recursive: true });
    },
  };
};
