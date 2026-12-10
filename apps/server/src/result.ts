import { type ApiError, type ApiErrorCode, type ApiErrorKind, apiError } from "@schreibzeug/files-api";

/** Expected failures are values; only bugs and outages throw. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: ApiError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });

/** A failure with one of the server's messages (files-api API_MESSAGES), which the app says in its language. */
export const fail = <T = never>(kind: ApiErrorKind, code: ApiErrorCode): Result<T> => ({
  ok: false,
  error: apiError(kind, code),
});

/**
 * A failure in words of its own: a refusal of pdf-sign with its code, or what has no code (a
 * request that does not pass its schema, the answer of an editor's tab), which the app shows as it is.
 */
export const failWith = <T = never>(
  kind: ApiErrorKind,
  { message, code }: { message: string; code?: string | undefined },
): Result<T> => ({ ok: false, error: code === undefined ? { kind, message } : { kind, code, message } });

/** A value that fails its schema, in the schema's words (`fallback` without any). */
export const failSchema = <T = never>(
  { issues }: { issues: readonly { message: string }[] },
  fallback: string,
): Result<T> => failWith("invalid", { message: issues[0]?.message ?? fallback });

export const statusOf = (kind: ApiErrorKind) =>
  (
    ({
      not_found: 404,
      name_taken: 409,
      conflict: 409,
      invalid: 400,
      not_a_folder: 422,
      too_large: 413,
      too_many_requests: 429,
      link_expired: 410,
      upstream_failed: 502,
      upstream_refused: 502,
      unauthorized: 401,
      forbidden: 403,
      internal: 500,
    }) as const
  )[kind];
