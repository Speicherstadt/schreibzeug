/** So viele Seiten hat kein Scan. */
const MAX_PAGES = 5000;

/**
 * Ob die Liste der Seiten eines TIFF im Kreis läuft (TIFF 6.0, Abschnitt 2: Am Ende jeder steht, wo die nächste beginnt).
 * x2t folgte ihr für immer, und das Dokument ginge nie auf.
 */
export const hasEndlessPages = (bytes: Uint8Array): boolean => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const isLittle = bytes[0] === 0x49;
  if (bytes[isLittle ? 2 : 3] !== 42 || bytes[1] !== bytes[0]) return false;
  /** Wo die nächste Seite beginnt; 0, wenn keine kommt. */
  const next = (at: number): number => {
    if (at === 0 || at + 2 > bytes.length) return 0;
    const end = at + 2 + 12 * view.getUint16(at, isLittle);
    return end + 4 > bytes.length ? 0 : view.getUint32(end, isLittle);
  };
  const first = bytes.length < 8 ? 0 : view.getUint32(4, isLittle);
  return Array.from({ length: MAX_PAGES }).reduce<number>(next, first) !== 0;
};
