import { createOriginCheck } from "@speicherstadt/auth-security";
import { createMiddleware } from "hono/factory";
import type { AuthEnv } from "../session/context";

const READING = new Set(["GET", "HEAD", "OPTIONS"]);

const isWebSocketUpgrade = (headers: Headers) => headers.get("upgrade")?.toLowerCase() === "websocket";

const isHttpOrigin = (entry: string) => {
  const parsed = URL.parse(entry);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:");
};

/**
 * Whether a request comes from a page of this server or of an origin it trusts. Delegates the
 * Fetch Metadata / Origin / Referer check to `@speicherstadt/auth-security`. Non-HTTP(S) origins
 * configured as trusted (such as the Tauri desktop app's `tauri://localhost`) are matched exactly
 * and never passed to `new URL().origin` (which evaluates to `"null"` for custom schemes).
 */
export const fromTrustedOrigin = (request: Request, trusted: readonly string[]): boolean => {
  const origin = request.headers.get("origin");
  if (origin && origin !== "null" && trusted.includes(origin)) return true;
  const ownOrigin = new URL(request.url).origin;
  const check = createOriginCheck({ allowed: [ownOrigin, ...trusted.filter(isHttpOrigin)] });
  // createOriginCheck skips GET/HEAD/OPTIONS; requireTrustedOrigin already filters reading methods,
  // while WebSocket upgrades (GET) and direct callers expect fromTrustedOrigin to check regardless of method.
  const target = READING.has(request.method.toUpperCase())
    ? new Request(request.url, { method: "POST", headers: request.headers })
    : request;
  return check(target).ok;
};

/**
 * Cookies are `SameSite=Lax`: a page on another origin of the same site (another subdomain beside
 * Kontext, another port of the host) still sends them with a form, a `fetch` or a WebSocket. So what
 * changes something with a session, and the WebSocket upgrades of the relay and the editor jobs,
 * must come from this server's pages or a trusted origin (`SCHREIBZEUG_URL`,
 * `SCHREIBZEUG_TRUSTED_ORIGINS`); anything else gets 403. A token is not sent by the browser on its
 * own, so requests with one are not checked.
 */
export const requireTrustedOrigin = (trusted: readonly string[]) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const changes = !READING.has(c.req.method) || isWebSocketUpgrade(c.req.raw.headers);
    if (c.var.via !== "session" || !changes || fromTrustedOrigin(c.req.raw, trusted)) return next();
    return c.json(
      { error: { kind: "forbidden" as const, message: "Diese Anfrage kommt nicht von Schreibzeug." } },
      403,
    );
  });
