/**
 * Jede Ablehnung hat einen Code, damit die Oberfläche sie in ihrer Sprache sagt (apps/web
 * api/errors.ts); `error` ist der deutsche Satz für alle anderen, etwa die API des Servers.
 */
export type RefusalCode =
  // Das PDF selbst
  | "xref_mismatch"
  | "linearized"
  | "unreadable_end"
  | "too_many_objects"
  | "encrypted"
  | "certified_no_change"
  | "certified_no_annotation"
  // Die Zertifikatsdatei
  | "wrong_password"
  | "certificate_unreadable"
  | "no_rsa_key"
  | "no_certificate"
  // Der Platz für die Signatur
  | "no_placeholder"
  | "placeholder_damaged"
  | "too_large_for_placeholder"
  | "signature_does_not_fit"
  // Der Zeitstempel (RFC 3161)
  | "no_timestamp"
  // Seiten und Felder einer gezeichneten Unterschrift
  | "no_media_box"
  | "empty_media_box"
  | "rotate_not_a_number"
  | "rotate_unknown"
  | "field_off_page"
  | "page_missing"
  | "no_fields"
  | "too_many_fields"
  | "ink_empty"
  | "ink_too_many_points"
  | "ink_invalid_points";

/** Was abgelehnt wurde; `detail` ist, was eine Bibliothek dazu sagte (certificate_unreadable), oder der Grund fürs Protokoll (no_timestamp). */
type Refused = { error: string; code: RefusalCode; detail?: string };

/** Erwartete Fehler sind Werte: ein falsches Passwort, eine Datei ohne Schlüssel, ein zu großes PDF. */
export type Signed<T> = { ok: true; value: T } | ({ ok: false } & Refused);

/** Wird nur innerhalb des Pakets geworfen und an seinem Rand zum Wert (asResult). */
type Refusal = { refusal: Refused };

export function refuse(message: string, code: RefusalCode, detail?: string): never {
  throw {
    refusal: detail === undefined ? { error: message, code } : { error: message, code, detail },
  } satisfies Refusal;
}

export const isRefusal = (error: unknown): error is Refusal =>
  typeof error === "object" && error !== null && "refusal" in error;

export const asResult = async <T>(run: () => T | Promise<T>): Promise<Signed<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (isRefusal(error)) return { ok: false, ...error.refusal };
    throw error;
  }
};
