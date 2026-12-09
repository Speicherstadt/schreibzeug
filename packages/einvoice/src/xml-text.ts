/**
 * What XML 1.0 has no character for (its production Char: C0 controls but tab, LF and CR, lone
 * surrogates, U+FFFE and U+FFFF), as a space: Word's line break (U+000B) reads as one.
 */
const NOT_XML_CHAR = /[^\t\n\r\x20-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

/** Text XML 1.0 can hold: every character it has none for becomes a space. */
export const xmlChars = (text: string): string => text.replace(NOT_XML_CHAR, " ");

export const escapeXml = (text: string): string =>
  xmlChars(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
