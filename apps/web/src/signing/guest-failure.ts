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

/**
 * Warum eine Unterschrift nicht ankam, für jemanden ohne Konto: ohne das Zertifikat des Servers, das nur
 * dessen Verwaltung erneuern kann, und mit dem, was bleibt.
 */
export const sayToSigner = (error: unknown): string => {
  const code = isApiFailure(error) ? error.error.code : undefined;
  const said = code === "signing_certificate_expired" ? m.sign_page_cannot_sign() : messageOf(error);
  return NOTHING_RECORDED.has(code) ? `${said} ${m.sign_page_kept()}` : said;
};
