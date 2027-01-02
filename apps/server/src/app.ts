import { apiError, type ServerInfo } from "@schreibzeug/files-api";
import { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { type AccountDeps, accountRoutes } from "./accounts/routes";
import { type AgentHub, createAgentHub } from "./agent/hub";
import { agentRoutes, agentSocketRoutes } from "./agent/routes";
import { type Auth, sessionUser } from "./auth/auth";
import type { Bearer } from "./auth/bearer";
import { bearerToken, requireUser } from "./auth/middleware";
import { requireTrustedOrigin } from "./auth/origin";
import { tokenRoutes } from "./auth/token-routes";
import type { Hub } from "./collab/hub";
import { collabRoutes } from "./collab/routes";
import type { ArchiveConfig } from "./config";
import { archiveRoutes } from "./files/archive-routes";
import { importRoutes } from "./files/import-routes";
import { type FilesDeps, filesRoutes, invitationRoutes } from "./files/routes";
import { trashRoutes } from "./files/trash-routes";
import { failedHealthChecks } from "./health";
import { authBodyLimit, defaultBodyLimit } from "./limits";
import { type AuthEnv, requireSession } from "./session/context";
import type { SigningMail } from "./signing/delivery";
import { signatureRequestRoutes, signingRoutes } from "./signing/routes";
import type { ServerSignature } from "./signing/server-signature";
import { bindSignInSession, type OpenSockets, openSockets } from "./sockets";

export type AppDeps = FilesDeps & {
  auth: Auth;
  dataDir: string;
  /** Signiert ein PDF nach jeder Unterschrift einer Person (signing/server-signature.ts). */
  serverSignature: ServerSignature;
  /** Ob das Protokoll der Vorgänge IP-Adressen speichert und zeigt (SCHREIBZEUG_SIGNING_LOG_IP). */
  logSigningIp: boolean;
  /** What the web app needs to know before signing in (sign-in through Kontext, the frame). */
  info?: ServerInfo;
  /** Der Mailserver für die Links zum Unterschreiben (signing/delivery.ts); ohne ihn verschickt der Server nichts. */
  mail?: SigningMail | undefined;
  /** Requests from Kontext on someone's behalf (auth/bearer.ts); absent: sessions only. */
  bearer?: Bearer;
  log?: (message: string, error: unknown) => void;
  /** The collaboration relay; its WebSocket upgrade depends on the runtime (Bun in main.ts). */
  collab?: { hub: Hub; upgradeWebSocket: UpgradeWebSocket };
  /** Jobs for open editors (agent/hub.ts); its tabs connect over the collaboration's WebSocket upgrade. */
  agent?: AgentHub;
  /** Origins besides the request's own whose pages may change things with a session (auth/origin.ts). */
  trustedOrigins?: readonly string[];
  /** Origins whose links `POST /files/import` may fetch (SCHREIBZEUG_IMPORT_ORIGINS); empty: none. */
  importOrigins?: readonly string[];
  /** How long fetching a linked file may take; absent: files/import.ts IMPORT_TIMEOUT_MS. */
  importTimeoutMs?: number;
  /** The archive documents can be saved to (SCHREIBZEUG_ARCHIVE_*); absent: not offered. */
  archive?: ArchiveConfig | undefined;
  /** How long the archive may take for a document; absent: files/archive.ts ARCHIVE_TIMEOUT_MS. */
  archiveTimeoutMs?: number;
};

/** Whether there is an archive, and its name; its address and its token stay on the server. */
export const withArchive = (info: ServerInfo, archive: ArchiveConfig | undefined): ServerInfo =>
  archive && info.mode === "server" ? { ...info, archive: archive.name ? { name: archive.name } : {} } : info;

/** Whether the server sends the links to sign itself; with what stays on the server. */
const withMail = (info: ServerInfo, mail: SigningMail | undefined): ServerInfo =>
  mail && info.mode === "server" ? { ...info, signatureMail: true } : info;

/** Was die Kontenverwaltung von Better Auth und den offenen Sockets braucht. */
const accountDeps = (db: FilesDeps["db"], auth: Auth, sockets: OpenSockets): AccountDeps => ({
  db,
  storeVerification: async (entry) => (await auth.$context).internalAdapter.createVerificationValue(entry),
  // Better Auth löscht jede Sitzung einzeln und ruft dabei den Hook, der ihre Sockets schließt
  // (auth.ts); die übrigen Sockets der Person schließt userSignedOut.
  signOutEverywhere: async (userId) => {
    await (await auth.$context).internalAdapter.deleteUserSessions(userId);
    sockets.userSignedOut(userId);
  },
  accountDeleted: sockets.accountDeleted,
});

/**
 * The whole HTTP surface under /api. Built from its dependencies, so the tests run it against a
 * test database and a temporary blob folder with `app.request()` and no open port.
 *
 * Better Auth answers under /api/auth (sign-up, sign-in, sign-out, session), what a link
 * shares can be read without signing in, and someone asked to sign a PDF signs with their link
 * alone (signing/routes.ts); everything after that needs a session, a token from the
 * sign-in provider, or a personal access token (auth/tokens.ts); tokens and live editing sessions
 * are for the person in the app. With a session, what changes something and the WebSocket upgrades
 * must come from a page of this server or a trusted origin (auth/origin.ts). `DELETE /api/sessions` is only for the sign-in provider's server,
 * with a token for the person: Kontext ends someone's sessions here when they leave the company or
 * are locked (auth/bearer.ts).
 */
export const createApp = ({
  log = console.error,
  collab,
  auth,
  dataDir,
  info = { mode: "server" },
  mail,
  bearer,
  agent = createAgentHub(),
  trustedOrigins = [],
  importOrigins = [],
  importTimeoutMs,
  archive,
  archiveTimeoutMs,
  ...deps
}: AppDeps) => {
  // Sockets werden beim Öffnen und bei Änderungen ihrer Zugriffsrechte geprüft.
  const sockets = openSockets({ db: deps.db, ...(collab ? { collab: collab.hub } : {}), agent, log });
  return new Hono<AuthEnv>()
    .basePath("/api")
    .get("/health", async (c) => {
      const failed = await failedHealthChecks(deps.db, dataDir);
      return failed.length ? c.json({ ok: false, failed }, 503) : c.json({ ok: true });
    })
    .get("/info", (c) => c.json(withMail(withArchive(info, archive), mail)))
    .on(["GET", "POST"], "/auth/*", authBodyLimit, (c) => auth.handler(c.req.raw))
    .use(defaultBodyLimit)
    .route("/", invitationRoutes(deps))
    .route(
      "/",
      signingRoutes({
        ...deps,
        mail,
        log,
        trustedOrigins,
        signedInUser: async (headers) => (await sessionUser(auth, headers))?.id ?? null,
      }),
    )
    .delete("/sessions", async (c) => {
      const token = bearerToken(c.req.raw.headers);
      const result = bearer && token ? await bearer.endSessions(token) : "refused";
      return result === "refused"
        ? c.json({ error: apiError("unauthorized", "signed_out") }, 401)
        : c.body(null, 204);
    })
    .use(requireUser(auth, deps.db, bearer))
    .use(requireTrustedOrigin(trustedOrigins))
    .route("/", tokenRoutes(deps))
    .route("/", accountRoutes(accountDeps(deps.db, auth, sockets)))
    .route(
      "/",
      filesRoutes({
        ...deps,
        relay: collab?.hub,
        baseVersion: (fileId) => collab?.hub.session(fileId)?.baseVersion,
        onAccessChange: sockets.accessChanged,
      }),
    )
    .route("/", trashRoutes({ db: deps.db, onAccessChange: sockets.accessChanged }))
    .route(
      "/",
      importRoutes({ ...deps, importOrigins, ...(importTimeoutMs === undefined ? {} : { importTimeoutMs }) }),
    )
    .route(
      "/",
      archiveRoutes({
        ...deps,
        archive,
        log,
        ...(archiveTimeoutMs === undefined ? {} : { archiveTimeoutMs }),
      }),
    )
    .route("/", signatureRequestRoutes({ ...deps, mail, log, storedVersion: collab?.hub.storedVersion }))
    .route("/", agentRoutes({ db: deps.db, hub: agent }))
    .use("/collab/*", requireSession, bindSignInSession(auth))
    .use("/agent/*", requireSession, bindSignInSession(auth))
    .route("/", collab ? collabRoutes(collab) : new Hono<AuthEnv>())
    .route(
      "/",
      collab
        ? agentSocketRoutes({ db: deps.db, hub: agent, upgradeWebSocket: collab.upgradeWebSocket })
        : new Hono<AuthEnv>(),
    )
    .onError((error, c) => {
      log("[api]", error);
      return c.json({ error: apiError("internal", "internal") }, 500);
    });
};

/** The route types the web app's `hc` client is built from. */
export type AppType = ReturnType<typeof createApp>;
