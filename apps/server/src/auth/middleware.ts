import { createMiddleware } from "hono/factory";
import { isLocked } from "../accounts/status";
import type { Database } from "../db/database";
import { type AuthEnv, refuse } from "../session/context";
import { type Auth, sessionUser } from "./auth";
import type { Bearer } from "./bearer";
import { TOKEN_PREFIX, verifyToken } from "./tokens";

const BEARER = /^Bearer\s+(\S+)$/i;

/** The bearer token a request carries, if any. */
export const bearerToken = (headers: Headers): string | undefined =>
  headers.get("authorization")?.match(BEARER)?.[1];

const READING = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Lets a request through with a session, a personal access token (tokens.ts, "sz_…"), or a token
 * from the sign-in provider (bearer.ts) when the server has one; its user is `c.var.user` from then
 * on. A personal access token is judged by itself alone: a wrong one is refused, not taken as a
 * request without one. A "read" token only reads.
 */
export const requireUser = (auth: Auth, db: Database, bearer?: Bearer) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const token = bearerToken(c.req.raw.headers);
    if (token?.startsWith(TOKEN_PREFIX)) {
      const access = verifyToken(db, token);
      if (!access) return refuse(c, 401, "token_invalid");
      if (isLocked(db, access.user.id)) return refuse(c, 403, "account_locked");
      if (access.scope === "read" && !READING.has(c.req.method)) {
        return refuse(c, 403, "token_read_only");
      }
      c.set("user", access.user);
      c.set("via", "token");
      c.set("token", access);
      return next();
    }
    const byProvider = Boolean(bearer && token);
    const user = bearer && token ? await bearer.person(token) : await sessionUser(auth, c.req.raw.headers);
    if (!user) return refuse(c, 401, "signed_out");
    // Ein gesperrtes Konto hat keine Sitzung mehr (accounts/routes.ts); ein Token von Kontext gilt
    // aber weiter, bis es abläuft, und eine Sitzung könnte während des Sperrens entstanden sein.
    if (isLocked(db, user.id)) return refuse(c, 403, "account_locked");
    c.set("user", user);
    c.set("via", byProvider ? "provider" : "session");
    await next();
  });

/**
 * For what only the person themselves may do, in the app with a session: managing tokens, joining
 * a live session, taking jobs for an open document. Neither a personal access token nor a token
 * the sign-in provider sends on someone's behalf will do: else a five-minute token from Kontext
 * could make a lasting one.
 */
export const requireSession = createMiddleware<AuthEnv>(async (c, next) => {
  if (c.var.via !== "session") return refuse(c, 403, "app_only");
  await next();
});
