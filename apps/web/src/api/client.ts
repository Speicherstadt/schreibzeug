import { type ApiError, apiErrorSchema } from "@schreibzeug/files-api";
import type { AppType } from "@schreibzeug/server";
import { hc } from "hono/client";
import type { SuccessStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { reasonOf } from "../lib/reason";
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

/** Jemand anderes hat gespeichert, seit entstand, was hier gespeichert werden sollte. */
export const isChangedSince = (error: unknown): boolean =>
  isApiFailure(error) && error.status === 409 && error.error.code === "changed_since";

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
 * Was in der App selbst scheiterte, nicht am Server, in Worten für die Person (`messageOf`). So kennzeichnet auch
 * editor-core seine Texte für die Person (engine-texts.ts `errorForPerson`).
 */
type OwnFailure = Error & { own: true };

/** `cause`: der technische Fehler dahinter, nicht für die Person. */
export const ownFailure = (text: string, cause?: unknown): OwnFailure =>
  Object.assign(new Error(text, { cause }), { own: true as const });

export const isOwnFailure = (value: unknown): value is OwnFailure => value instanceof Error && "own" in value;

/**
 * So beginnt es in Chromium, Firefox und Safari, wenn `fetch`, ein Modul oder das Skript eines Workers keine Antwort
 * bekommt, und so sagen es x2t (engine/frame/x2t/worker.js) und Tesseract, wenn ihnen eine Datei fehlt.
 */
const UNANSWERED = new RegExp(
  `^(\\w*Error: )?(${[
    "Failed to (fetch|execute 'importScripts')",
    "WorkerGlobalScope\\.importScripts",
    "NetworkError",
    "Network error while fetching",
    "Load failed",
    "error loading",
    "Importing a module",
    "Unable to preload CSS",
    "x2t\\.wasm could not be loaded",
    "WebAssembly compilation aborted: Network error",
  ].join("|")})`,
);

/**
 * Eine Anfrage ohne Antwort, kein Programmfehler. Nur am Text erkannt: Ein Fehler aus dem Rahmen der Engine ist hier
 * keine Instanz von `TypeError`, und aus einem Worker (x2t, Tesseract) kommt nur der Text.
 */
export const isUnanswered = (error: unknown): boolean => UNANSWERED.test(reasonOf(error));

/** Der Status, wenn der Server x2t oder Tesseract statt einer Datei etwas anderes schickte; er steht nur im Text. */
const ANSWERED =
  /^(?:\w*Error: )?(?:x2t\.wasm could not be loaded from \S+ \(|Network error while fetching \S+ Response code: )(\d+)/;

/** Darüber antwortete ein Proxy, der den Server nicht erreicht, wie in `isLost`. */
export const refusedStatus = (error: unknown): string | undefined => {
  const status = ANSWERED.exec(reasonOf(error))?.[1];
  return Number(status) <= 500 ? status : undefined;
};

/**
 * Für einen Schritt in der App, der unterwegs selbst etwas lädt, etwa Schriften für ein PDF: Was der Server
 * sagte oder nicht beantwortete, bleibt, wie es ist; alles andere heißt `text`, und der technische Fehler steht in
 * der Konsole.
 */
export const failureHere = (error: unknown, text: string): unknown => {
  const status = refusedStatus(error);
  if (isApiFailure(error) || isOwnFailure(error) || (!status && isUnanswered(error))) return error;
  console.error(error);
  return ownFailure(status ? m.client_unexpected_reply({ status }) : text, error);
};

/**
 * Die Meldung zu allem, was eine Anfrage oder ein Schritt darum herum wirft: der Fehler des Servers in der
 * Sprache der Oberfläche (api/errors.ts), in seinen eigenen Worten, wo die App keine dafür hat, oder was die
 * App selbst fand (`ownFailure`). Alles andere gilt als Anfrage ohne Antwort; der rohe Text eines
 * unerwarteten Fehlers ist nichts für die Person.
 */
export const messageOf = (error: unknown): string => {
  if (isApiFailure(error)) return sayError(error.error);
  return isOwnFailure(error) ? error.message : m.client_unreachable();
};
