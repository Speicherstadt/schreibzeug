import { type ApiError, apiErrorSchema } from "@schreibzeug/files-api";
import type { AppType } from "@schreibzeug/server";
import { hc } from "hono/client";
import type { SuccessStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { sayError } from "./errors";

/**
 * The typed client for the Schreibzeug server. Its routes and request bodies come from the server's own
 * types (`AppType`), so a changed route breaks the build here, not at run time. It asks for the
 * interface's language, in which the server names what it makes (a copy: "Report (Copy).docx").
 */
export const createApiClient = (baseUrl: string) =>
  hc<AppType>(baseUrl, { headers: () => ({ "accept-language": getLocale() }) }).api;

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * A failed request as an Error, so TanStack Query treats it as one; `error` is what the server said,
 * the Error's message the same in the interface's language.
 */
export type ApiFailure = Error & { status: number; error: ApiError };

export const isApiFailure = (value: unknown): value is ApiFailure =>
  value instanceof Error && "error" in value && "status" in value;

/**
 * Ob niemand sagt, was aus der Anfrage wurde: Die Verbindung riss ab, oder statt des Servers antwortete ein
 * Proxy, der ihn nicht mehr erreicht oder nicht länger wartet (502 bis 504, 524). Was der Server selbst
 * ablehnt, trägt einen `code`.
 */
export const isLost = (error: Error): boolean =>
  !isApiFailure(error) || (error.status > 500 && error.error.code === undefined);

type Reply = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

const failure = async (reply: Reply): Promise<ApiFailure> => {
  const parsed = apiErrorSchema.safeParse(await reply.json().catch(() => null));
  const error: ApiError = parsed.success
    ? parsed.data.error
    : { kind: "internal", message: m.client_unexpected_reply({ status: String(reply.status) }) };
  return Object.assign(new Error(sayError(error)), { status: reply.status, error });
};

/**
 * What a successful reply carries, as the route types it for `hc`: the bodies of its 2xx answers
 * (`never` for an untyped Response, whose status is any number).
 */
type SuccessBody<R> = R extends { status: infer U; json: () => Promise<infer T> }
  ? [Extract<U, SuccessStatusCode>] extends [never]
    ? never
    : T
  : never;

/** `S` only if it can read what the route answers with; otherwise a type error at the call. */
type FitsReply<R, S extends z.ZodType> = [SuccessBody<R>] extends [z.input<S>] ? S : never;

/**
 * The body of a successful reply, checked against the shared schema, so server and client that
 * drift apart fail loudly; a failed reply becomes an `ApiFailure`. A schema that does not fit the
 * route's reply type is already a type error.
 */
export const expectJson = async <R extends Reply, S extends z.ZodType>(
  reply: Promise<R>,
  schema: S & FitsReply<R, S>,
): Promise<z.output<S>> => {
  const response = await reply;
  if (!response.ok) throw await failure(response);
  return schema.parse(await response.json());
};

/** A reply whose body does not matter; a failed one becomes an `ApiFailure`. */
export const expectOk = async (reply: Promise<Reply>): Promise<void> => {
  const response = await reply;
  if (!response.ok) throw await failure(response);
};

export const expectBytes = async (reply: Promise<Reply>): Promise<Uint8Array> => {
  const response = await reply;
  if (!response.ok) throw await failure(response);
  return new Uint8Array(await response.arrayBuffer());
};

/**
 * The message to show for anything a request threw: the server's error in the interface's language
 * (api/errors.ts), its own words where the app has none for it.
 */
export const messageOf = (error: unknown): string =>
  isApiFailure(error) ? sayError(error.error) : m.client_unreachable();

/**
 * What to tell the person when a step failed that also works here in the browser: the server's message,
 * "not reachable" for a request that got no answer, or what went wrong here (saving, making a PDF).
 */
export const failureText = (error: unknown): string =>
  isApiFailure(error) || error instanceof TypeError || !(error instanceof Error)
    ? messageOf(error)
    : error.message;
