import type { ApiError, ApiErrorKind } from "./schemas";

/**
 * What the server answers when something expected fails, by code, in its own words (German). The
 * web app says each code in the interface's language (apps/web api/errors.ts); API and MCP clients
 * read these words. A new message gets a code here, so the app cannot miss it (a type error there).
 */
export const API_MESSAGES = {
  // Files and folders
  not_found: "Die Datei oder der Ordner existiert nicht.",
  owner_only: "Das darf nur, wem es gehört.",
  view_only: "Du darfst das nur ansehen.",
  name_taken: "In diesem Ordner gibt es schon etwas mit diesem Namen.",
  name_hidden: "Namen, die mit „.“ oder „~$“ beginnen, und Systemnamen wie desktop.ini sind nicht möglich.",
  not_a_file: "Das ist ein Ordner, keine Datei.",
  not_a_folder: "Das ist kein Ordner.",
  target_not_found: "Der Zielordner existiert nicht.",
  target_not_a_folder: "Das Ziel ist kein Ordner.",
  version_not_found: "Diese Version gibt es nicht.",
  move_into_foreign: "In fremde Ordner lässt sich nichts verschieben.",
  move_into_itself: "Ein Ordner kann nicht in sich selbst verschoben werden.",
  rename_needs_folder: "Umbenennen geht nur, wo du den Ordner siehst, in dem es liegt.",
  not_in_trash: "Das liegt nicht im Papierkorb.",
  parent_in_trash: "Der Ordner, in dem es lag, ist selbst im Papierkorb.",
  file_too_large: "Die Datei ist zu groß.",
  request_too_large: "Die Anfrage ist zu groß.",
  /** A save made over a version that is no longer the newest. */
  changed_since: "Die Datei wurde inzwischen gespeichert. Lade die neue Fassung oder speichere eine Kopie.",
  /** A save from a session that is gone: its copy must not become the newest version. */
  session_gone: "Die gemeinsame Sitzung ist vorbei.",
  not_all_saved:
    "Was jemand gerade in der Datei geändert hat, ist noch nicht gespeichert. Versuche es in ein paar Sekunden noch einmal. Hilft das nicht, öffne die Datei und speichere sie.",
  bad_if_match: "If-Match nennt keine Version (erwartet: SHA-256 in Anführungszeichen).",
  not_an_image: "Das ist kein Bild im Format PNG, JPEG, GIF oder BMP.",
  image_not_found: "Dieses Bild gibt es nicht.",
  // Files on this computer (the desktop app, apps/local)
  version_gone_here: "Diese Version der Datei gibt es auf diesem Computer nicht mehr.",
  server_only: "Das gibt es nur auf einem Schreibzeug-Server, nicht für Dateien auf diesem Computer.",
  trash_failed: "Das konnte nicht in den Papierkorb verschoben werden.",
  folder_read_only: "Der Ordner ist schreibgeschützt. Du darfst darin nichts ändern.",
  folder_unreadable: "Dir fehlt das Recht, den Ordner zu lesen.",
  file_unreadable: "Dir fehlt das Recht, die Datei zu lesen.",
  file_in_use: "Die Datei ist gerade in einem anderen Programm geöffnet.",
  /** The folder can be written to, the file or folder in it cannot be replaced or renamed. */
  entry_locked:
    "Das lässt sich gerade nicht ändern. Es ist schreibgeschützt oder in einem anderen Programm geöffnet.",
  disk_full: "Auf dem Laufwerk ist kein Platz mehr.",
  // Sharing
  already_yours: "Das gehört dir schon.",
  no_account: "Kein Konto mit dieser E-Mail.",
  invite_invalid: "Diese Einladung gilt nicht mehr.",
  // Opening from another app's link
  import_not_set_up: "Öffnen aus einem Link ist auf diesem Server nicht eingerichtet.",
  import_not_allowed: "Von dieser Adresse holt Schreibzeug keine Dateien.",
  link_expired: "Der Link ist abgelaufen oder ungültig.",
  import_unreachable: "Die Datei ließ sich nicht holen: Der Server dahinter antwortet nicht wie erwartet.",
  // The archive
  archive_not_set_up: "Ablegen im Archiv ist auf diesem Server nicht eingerichtet.",
  archive_unreachable: "Das Archiv ist nicht erreichbar oder antwortet nicht wie erwartet.",
  archive_refused:
    "Das Archiv hat den Zugang dieses Servers abgelehnt. Die Verwaltung muss den Schlüssel für das Archiv prüfen.",
  archive_too_large: "Die Datei ist dem Archiv zu groß.",
  archive_nothing_chosen: "Wähle aus, was ins Archiv soll.",
  archive_changed: "Die Datei wurde inzwischen gespeichert. Lege sie noch einmal ab.",
  /** Followed by why the original did not go (`cause`). */
  archive_partly: "Das PDF liegt im Archiv, das Original nicht:",
  not_a_pdf: "Das ist kein PDF.",
  pdf_too_large: "Das PDF ist zu groß.",
  // Signatures requested by link
  signing_only_pdf: "Unterschriften lassen sich nur für ein PDF anfordern.",
  signing_file_changed: "Die Datei wurde inzwischen gespeichert. Fordere die Unterschriften noch einmal an.",
  signing_changed_outside:
    "Die Datei wurde außerhalb des Editors gespeichert, der sie zeigt. Öffne sie neu und fordere die Unterschriften dann an.",
  signing_not_your_turn:
    "Vor dir unterschreiben noch andere. Du kannst unterschreiben, sobald du an der Reihe bist.",
  signing_link_invalid: "Dieser Link zum Unterschreiben gilt nicht (mehr).",
  signing_request_not_found: "Diesen Vorgang gibt es nicht.",
  signing_mail_not_set_up: "Dieser Server kann keine E-Mails verschicken.",
  signing_mail_limit:
    "So viele E-Mails verschickt der Server für ein Konto in 24 Stunden nicht. Versuche es später noch einmal oder fordere die Unterschriften ohne Versand an.",
  signing_mail_not_now: "An diese Person lässt sich gerade keine E-Mail verschicken.",
  signing_changed_meanwhile: "Der Vorgang hat sich gerade geändert. Bitte versuche es noch einmal.",
  signing_certificate_expired:
    "Der Server kann gerade nicht signieren: Sein Zertifikat gilt nicht (mehr). Es wurde nichts unterschrieben und nichts angefordert. Die Verwaltung des Servers muss das Zertifikat erneuern.",
  signature_too_large: "Die Unterschrift ist zu groß.",
  too_many_requests: "Zu viele Anfragen. Bitte warte kurz.",
  // Accounts and access
  signed_out: "Bitte melde dich an.",
  foreign_origin: "Diese Anfrage kommt nicht von Schreibzeug.",
  token_not_found: "Diesen Schlüssel gibt es nicht.",
  token_invalid: "Der Zugangsschlüssel gilt nicht (mehr).",
  token_read_only: "Dieser Zugangsschlüssel darf nur lesen.",
  app_only: "Das geht nur angemeldet in der App, nicht mit einem Zugangsschlüssel.",
  account_locked: "Dieses Konto ist gesperrt. Wende dich an die Verwaltung des Servers.",
  // Managing accounts (admins)
  admin_only: "Das dürfen nur Admins.",
  account_not_found: "Dieses Konto gibt es nicht.",
  lock_self: "Dein eigenes Konto kannst du nicht sperren.",
  last_admin: "Es muss einen Admin geben, der nicht gesperrt ist. Gib die Rolle zuerst weiter.",
  transfer_target:
    "An dieses Konto lassen sich die Dateien nicht übertragen. Wähle ein anderes, das nicht gesperrt ist.",
  account_changed: "Das Konto hat inzwischen andere Dateien oder Vorgänge. Sieh sie dir noch einmal an.",
  no_password: "Dieses Konto hat kein Passwort; es meldet sich über einen anderen Dienst an.",
  internal: "Interner Fehler.",
} as const;

export type ApiErrorCode = keyof typeof API_MESSAGES;

/** An expected failure with its code and the server's words for it. */
export const apiError = <K extends ApiErrorKind>(kind: K, code: ApiErrorCode) =>
  ({ kind, code, message: API_MESSAGES[code] }) satisfies ApiError;

/** Whether a client's first choice in `Accept-Language` is English; German otherwise, as before. */
export const prefersEnglish = (acceptLanguage: string | undefined): boolean =>
  /^\s*en\b/i.test(acceptLanguage ?? "");

/**
 * The word that marks a copy ("Bericht (Kopie).docx"), in the language a client asks for with
 * `Accept-Language`: English when its first choice is English, German otherwise, as before.
 */
export const copyMarkOf = (acceptLanguage: string | undefined): string =>
  prefersEnglish(acceptLanguage) ? "Copy" : "Kopie";
