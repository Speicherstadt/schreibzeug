import { mkdir, stat } from "node:fs/promises";
import { createBunWebSocket } from "@hono/bun";
import { createBlobStore } from "@schreibzeug/server/blobs";
import { createHub } from "@schreibzeug/server/collab/hub";
import { diskSpace } from "@schreibzeug/server/disk";
import { securityHeaders } from "@schreibzeug/server/security-headers";
import { shutDown, stopSignal } from "@schreibzeug/server/shutdown";
import { webRoutes } from "@schreibzeug/server/web";
import { Hono } from "hono";
import { createLocalApp, ownerAccess } from "./app";
import { readConfig } from "./config";
import { createFolder } from "./folder";
import { tokenGate } from "./gate";
import { createIds } from "./ids";
import { localMcpRoutes } from "./mcp";
import { createTrash } from "./trash";

/**
 * The local server the desktop app starts beside its window (docs/internals/desktop-internals.md). It prints one line,
 * `SCHREIBZEUG_LOCAL_READY <url>`, once it listens; the app opens `<url>/api/local/unlock?token=…`.
 */
const stopping = stopSignal();
const config = readConfig(process.env);
if (!config.ok) {
  console.error(`Invalid configuration:\n${config.error}`);
  process.exit(1);
}
const { root, rootName, token, port, webDir, cacheDir, maxUploadBytes, userName } = config.value;
if (!(await stat(root).catch(() => null))?.isDirectory()) {
  console.error(`Not a folder: ${root}`);
  process.exit(1);
}
await mkdir(cacheDir, { recursive: true });

const folder = createFolder({ root, ids: createIds(), trash: createTrash() });
const user = { id: "local", name: userName };
const hub = createHub({ access: ownerAccess(folder) });
const { upgradeWebSocket, websocket } = createBunWebSocket();
const app = createLocalApp({
  folder,
  rootName,
  user,
  gate: tokenGate(token),
  media: createBlobStore(cacheDir),
  maxUploadBytes,
  disk: diskSpace(root),
  collab: { hub, upgradeWebSocket },
});
const site = new Hono()
  .use(securityHeaders())
  .route("/", app)
  .route("/", localMcpRoutes({ api: app, token }));
// The bytes stay on this computer: compressing them would only cost time.
if (webDir) site.route("/", webRoutes(webDir, { compress: false }));
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch: site.fetch,
  websocket,
  maxRequestBodySize: maxUploadBytes + 1024 * 1024,
});
const url = `http://127.0.0.1:${server.port}`;
console.log(`SCHREIBZEUG_LOCAL_READY ${url}`);
if (!process.env.SCHREIBZEUG_LOCAL_TOKEN) console.log(`Open ${url}/api/local/unlock?token=${token}`);

/** Started by the desktop app: its end closes our stdin, also when it crashed (local.rs). */
const stdinClosed = new Promise<void>((resolve) => {
  if (process.env.SCHREIBZEUG_LOCAL_EXIT_WITH_STDIN !== "1") return;
  process.stdin.on("end", () => resolve());
  process.stdin.on("close", () => resolve());
  process.stdin.resume();
});

await Promise.race([stopping, stdinClosed]);
await shutDown({ server, hub });
process.exit(0);
