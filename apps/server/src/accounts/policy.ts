/**
 * Die Annahmen aus #153, die der Maintainer noch bestätigt: Jede, die Code braucht, steht nur hier.
 * Die übrigen brauchen keinen und stehen in docs/accounts.md, „Managing accounts“:
 * - Das älteste Konto wird Admin, auf neuen Servern das erste (status.ts makeFirstAdmin) und auf
 *   bestehenden per Migration 0009, mit derselben Reihenfolge.
 * - Ein gesperrtes Konto verliert nur den eigenen Zugang: Was es geteilt hat, bleibt für die anderen
 *   nutzbar, und seine Unterschriften-Anfragen bleiben offen (files/access.ts fragt nicht danach).
 * - Mit Kontext als Anmeldung bleibt die Seite „Konten“, wie sie ist.
 */
export const ACCOUNT_POLICY = {
  /** Wie lange ein Link zum Zurücksetzen des Passworts gilt; er gilt einmal. */
  resetLinkHours: 24,
  /** Ob das Zurücksetzen alle Sitzungen des Kontos beendet (und damit seine offenen Editoren). */
  resetEndsSessions: true,
  /**
   * Ob es den Link nur für Konten mit Passwort gibt. Better Auth legte sonst einem Konto, das sich
   * nur über Kontext anmeldet, ein Passwort an (utils/password.mjs resetCredentialPassword).
   */
  resetLinkNeedsPassword: true,
} as const;
