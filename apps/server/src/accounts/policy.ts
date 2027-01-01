/**
 * Die Entscheidungen aus #153 zu Rolle, Sperre und Link, vom Maintainer bestätigt; die Einstellungen
 * unten sind die, die sich mit einem Wert ändern lassen (docs/internals/accounts-internals.md, „Managing accounts“).
 * Ändert sich eine, ändern sich auch die Texte, die sie nennen (apps/web messages:
 * accounts_section_reset_created, reset_page_hint).
 * - Das älteste Konto wird Admin, auf neuen Servern das erste (status.ts makeFirstAdmin) und auf
 *   bestehenden per Migration 0010, mit derselben Reihenfolge.
 * - Ein gesperrtes Konto verliert nur den eigenen Zugang: Was es geteilt hat, bleibt für die anderen
 *   nutzbar, und seine Unterschriften-Anfragen bleiben offen (files/access.ts fragt nicht danach).
 * - Zugangsschlüssel eines gesperrten Kontos bleiben bestehen; sie gelten nicht, solange es gesperrt
 *   ist (auth/middleware.ts), und nach dem Entsperren wieder.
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
