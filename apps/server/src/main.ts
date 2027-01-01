import { join, resolve } from "node:path";
import { createBunWebSocket } from "@hono/bun";
import { Hono } from "hono";
import { createAgentHub } from "./agent/hub";
import { createApp } from "./app";
import { createAuth, OIDC_PROVIDER } from "./auth/auth";
import { createBearer } from "./auth/bearer";
import { createClientAddressMarker } from "./auth/client-ip";
import { loadSecret } from "./auth/secret";
import { collectBlobs } from "./blob-collection";
import { createBlobStore } from "./blobs";
import { createHub } from "./collab/hub";
import { createJournal } from "./collab/journal";
import { MAX_MESSAGE_BYTES } from "./collab/limits";
import { readConfig } from "./config";
import { connect, migrateDatabase } from "./db/database";
import { diskSpace } from "./disk";
import { roleOf } from "./files/access";
import { hasVersion } from "./files/thinning";
import { expireTrash } from "./files/trash";
import { createMailer } from "./mail/mailer";
import { mcpRoutes } from "./mcp";
import { securityHeaders } from "./security-headers";
import { shutDown, stopSignal } from "./shutdown";
import { hiddenIpsNote } from "./signing/events";
import { loadSigningIdentity } from "./signing/identity";
import { failInterruptedMails } from "./signing/mails";
import { createServerSignature, describeIdentity } from "./signing/server-signature";
import { createTimestamp } from "./signing/timestamp";
import { openSockets } from "./sockets";
import { webRoutes } from "./web";

const stopping = stopSignal();
const config = readConfig(process.env);
if (!config.ok) {
  console.error(`Invalid configuration:\n${config.error}`);
  process.exit(1);
}

const {
  dataDir: configuredDataDir,
  port,
  maxUploadBytes,
  authSecret,
  openSignup,
  trustedOrigins,
  trustedProxies,
  webDir,
  publicUrl,
  embedOrigin,
  oidc,
  versionPolicy,
  trashDays,
  importOrigins,
  archive,
  signing,
  tsaUrl,
  logSigningIp,
  mail,
} = config.value;
const dataDir = resolve(configuredDataDir);
const signingIdentity = await loadSigningIdentity(signing, dataDir, new Date());
if (!signingIdentity.ok) {
  console.error(`The server cannot sign PDFs:\n${signingIdentity.error}`);
  process.exit(1);
}
console.log(`Signing PDFs with the certificate ${describeIdentity(signingIdentity.value)}`);
// SQLite-Datei und Blobs liegen für die Datensicherung im selben Ordner.
const { db, close } = connect(join(dataDir, "schreibzeug.db"));
migrateDatabase(db);
const hiddenIps = logSigningIp ? null : hiddenIpsNote(db);
if (hiddenIps) console.log(hiddenIps);
failInterruptedMails(db);

const blobs = createBlobStore(join(dataDir, "blobs"));
// Erst der abgelaufene Papierkorb (SCHREIBZEUG_TRASH_DAYS), dann die Bytes, auf die nichts mehr zeigt:
// die der ausgedünnten Versionen (files/thinning.ts) und die der gelöschten Dateien.
const CLEANUP_MS = 6 * 60 * 60 * 1000;
const cleanUp = async () => {
  try {
    const expired = expireTrash(db, trashDays, new Date());
    if (expired > 0) console.log(`Deleted ${expired} expired entries from the trash.`);
  } catch (error) {
    console.error("Emptying the expired trash failed:", error);
  }
  await collectBlobs(db, blobs, new Date()).then(
    ({ blobsRemoved, temporariesRemoved, failed }) => {
      if (blobsRemoved + temporariesRemoved > 0)
        console.log(
          `Removed ${blobsRemoved} unused blobs and ${temporariesRemoved} leftover temporary files.`,
        );
      if (failed.length > 0) console.error(`Could not remove ${failed.length} blobs or temporary files:`);
      for (const { name, error } of failed) console.error(`  ${name}:`, error);
    },
    (error) => console.error("Collecting unused blobs failed:", error),
  );
};
setInterval(cleanUp, CLEANUP_MS).unref();

// Das Protokoll offener Sitzungen steht in der Datenbank und übersteht einen Neustart (collab/journal.ts).
const hub = createHub({
  journal: createJournal(db),
  hasVersion: hasVersion(db),
  access: async (fileId, userId) => {
    const found = roleOf(db, userId, fileId);
    return found?.node.kind === "file" && found.node.version !== null
      ? { version: found.node.version, role: found.role }
      : null;
  },
});
const agent = createAgentHub();
// Ending a sign-in closes the editors' sockets it opened (sockets.ts).
const sockets = openSockets({ db, collab: hub, agent });
const auth = createAuth({
  db,
  secret: await loadSecret(authSecret, join(dataDir, "auth-secret")),
  openSignup,
  trustedOrigins,
  baseUrl: publicUrl,
  oidc,
  rateLimit: process.env.NODE_ENV !== "test",
  onSessionEnded: sockets.sessionEnded,
});
const { upgradeWebSocket, websocket } = createBunWebSocket();
const app = createApp({
  auth,
  agent,
  db,
  dataDir,
  blobs,
  versionPolicy,
  maxUploadBytes,
  importOrigins,
  archive,
  serverSignature: createServerSignature({
    identity: signingIdentity.value,
    timestamp: tsaUrl ? createTimestamp({ url: tsaUrl, log: console.error }) : undefined,
    log: console.error,
  }),
  logSigningIp,
  mail: mail && { send: createMailer(mail), publicUrl: mail.publicUrl },
  disk: diskSpace(dataDir),
  pendingShares: Boolean(oidc),
  collab: { hub, upgradeWebSocket },
  // Behind a proxy that does not pass the Host on, the request's own origin is not the public one.
  trustedOrigins: [...(publicUrl ? [new URL(publicUrl).origin] : []), ...trustedOrigins],
  // Kontext's tokens name this server's address, so they need it (SCHREIBZEUG_URL).
  ...(oidc && publicUrl
    ? {
        bearer: createBearer({
          db,
          issuer: oidc.issuer,
          audience: publicUrl,
          clientId: oidc.clientId,
          providerId: OIDC_PROVIDER,
          onSessionsEnded: sockets.userSignedOut,
        }),
      }
    : {}),
  info: {
    mode: "server",
    ...(oidc ? { oidc: { name: oidc.name } } : {}),
    ...(embedOrigin ? { embedOrigin } : {}),
  },
});
// The API and the MCP endpoint first; the web app, when there is one to serve, gets every other path.
const site = new Hono()
  .use(securityHeaders())
  .route("/", app)
  .route("/", mcpRoutes({ db, api: app, publicUrl }));
if (webDir) site.route("/", webRoutes(webDir, { embedOrigin }));
const markClient = createClientAddressMarker(trustedProxies);
// Bun's own limit is 128 MB; uploads are bounded by the API's body limit instead.
const server = Bun.serve({
  port,
  // Better Auth counts sign-in tries by this address (auth/client-ip.ts).
  fetch: (request, bun) => site.fetch(markClient(request, bun.requestIP(request)?.address), bun),
  // A larger message closes the socket (code 1009); an engine's change batches stay far below.
  websocket: { ...websocket, maxPayloadLength: MAX_MESSAGE_BYTES },
  maxRequestBodySize: maxUploadBytes + 1024 * 1024,
});
console.log(`Schreibzeug server on http://localhost:${server.port}`);

await stopping;
await shutDown({ server, hub });
close();
process.exit(0);
