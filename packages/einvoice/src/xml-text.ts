/**
 * Was XML 1.0 nicht als Zeichen kennt (Produktion Char: C0-Steuerzeichen außer Tab, LF und CR,
 * einzelne Surrogate, U+FFFE und U+FFFF); als Leerzeichen gelesen, wie Words Zeilenumbruch (U+000B).
 */
const NOT_XML_CHAR = /[^\t\n\r\x20-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

/** Text, den XML 1.0 aufnehmen kann: jedes Zeichen, das es nicht kennt, wird ein Leerzeichen. */
const xmlChars = (text: string): string => text.replace(NOT_XML_CHAR, " ");

/** Ohne Zeichen, die XML 1.0 nicht kennt, ohne Leerraum an den Enden; was leer ist, lässt der Writer weg. */
export const xmlText = (value: string | undefined): string => xmlChars(value ?? "").trim();

/** Eine Kennung (USt-IdNr., IBAN, BIC), wie der Writer sie schreibt: ohne Leerraum, in Großbuchstaben. */
export const compact = (value: string): string => value.replace(/\s+/g, "").toUpperCase();

export const escapeXml = (text: string): string =>
  xmlChars(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
