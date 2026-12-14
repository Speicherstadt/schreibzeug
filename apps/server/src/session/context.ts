import { type ApiErrorCode, apiError, type TokenScope } from "@schreibzeug/files-api";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

/*
 * What a route learns about the signed-in person, and the answers that refuse them. Here, below
 * auth/ and files/, so that the routes in files/ need nothing from auth/, which itself calls into
 * files/ when someone signs in (invitations, pending shares).
 */

/** The signed-in person as the API sees them. */
export type SessionUser = { id: string; name: string; email: string };

/** Who a request with this token acts for, and how far; the token's name says through what. */
export type TokenAccess = { user: SessionUser; tokenId: string; tokenName: string; scope: TokenScope };

/** How a request was signed in: a session cookie, a personal access token, or the sign-in provider. */
export type SignedInBy = "session" | "token" | "provider";

/**
 * What routes behind `requireUser` find on the context: the user, how they signed in, and the
 * personal access token the request came with, if it came with one; on a WebSocket upgrade the id
 * of the session it came with (app.ts), whose end closes the socket.
 */
export type AuthEnv = {
  Variables: { user: SessionUser; via?: SignedInBy; token?: TokenAccess; signInSession?: string };
};

/** Who asks may not: 401 for no one signed in, 403 for someone who may not do this. */
export const refuse = (c: Context, status: 401 | 403, code: ApiErrorCode) =>
  c.json(
    { error: apiError(status === 401 ? ("unauthorized" as const) : ("forbidden" as const), code) },
    status,
    status === 401 ? { "www-authenticate": 'Bearer realm="schreibzeug"' } : {},
  );

/**
 * For what a "read" token must not reach although it only reads: the secrets of links, which would
 * let another account edit what the token may only look at.
 */
export const refuseReadToken = createMiddleware<AuthEnv>(async (c, next) => {
  if (c.var.token?.scope === "read") return refuse(c, 403, "token_read_only");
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
