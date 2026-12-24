import { isApiFailure, messageOf } from "../api/client";
import { m } from "../paraglide/messages";

/**
 * Bei diesen Fehlern hat der Server sicher nichts festgehalten (apps/server signing/server-signature.ts):
 * Der Link gilt weiter. Bei jedem anderen, etwa einem Timeout des Proxys, ist das offen.
 */
const NOTHING_RECORDED: ReadonlySet<string | undefined> = new Set([
  "no_timestamp",
  "signing_certificate_expired",
]);

const codeOf = (error: unknown) => (isApiFailure(error) ? error.error.code : undefined);

/**
 * Warum eine Unterschrift nicht ankam, für jemanden ohne Konto: ohne das Zertifikat des Servers, das nur
 * dessen Verwaltung erneuern kann.
 */
export const reasonForSigner = (error: unknown): string =>
  codeOf(error) === "signing_certificate_expired" ? m.sign_page_cannot_sign() : messageOf(error);

/** Dasselbe im offenen Dialog, mit dem, was bleibt; ist er zu, ist die Zeichnung weg. */
export const sayToSigner = (error: unknown): string =>
  NOTHING_RECORDED.has(codeOf(error))
    ? `${reasonForSigner(error)} ${m.sign_page_kept()}`
    : reasonForSigner(error);
