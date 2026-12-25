/**
 * Welche Ersatzschriften die Engine vormerkt und dann lädt: zu jedem Zeichen im Text die seines Bereichs, ob die
 * Schrift des Textes es hat oder nicht (common/libfont/character.js getFontBySymbol), beim Messen nur, wenn es dort
 * fehlt (common/libfont/textmeasurer.js GetFontBySymbol). Das trifft auch Zeichen, die niemand sieht oder
 * geschrieben hat.
 */

/** common/libfont/character.js `CSymbolRange`. */
type SymbolRange = { Start: number; End: number; Name: string };

/** common/libfont/character.js `FontPickerByCharacter`. */
export type FontPicker = {
  getFontBySymbol(char: number): string;
  /** Alle Bereiche mit ihrer Ersatzschrift und die, für die sie schon vorgemerkt ist. */
  Ranges: SymbolRange[];
  UsedRanges: SymbolRange[];
};

/** common/libfont/textmeasurer.js. */
type TextMeasurer = {
  m_oManager: { m_pFont: { GetGIDByUnicode(char: number): number } | null };
  SetFontInternal(name: string, size: number, style: number): void;
  GetGraphemeByUnicode(char: number, fontName: string, fontStyle: number): number;
};

export type FallbackFontWindow = {
  AscFonts: { FontPickerByCharacter: FontPicker; MEASURE_FONTSIZE: number; NO_GRAPHEME: number };
  AscCommon: {
    g_oTextMeasurer: TextMeasurer;
    /** common/GlobalLoaders.js: fragt nur, lädt nichts. */
    g_font_loader: { CheckFontsNeedLoading(fonts: { name: string }[]): boolean };
  };
};

/**
 * Sucht für einen Zeilenumbruch und andere Steuerzeichen keine Schrift. Die Engine holte dafür nach dem ersten
 * Enter in einem Formularfeld eine koreanische, 9 MB, und die Taste, bei der das Feld das bemerkte, ging
 * verloren (#551).
 */
export const skipFontsForControlCharacters = ({
  AscFonts,
}: {
  AscFonts: Pick<FallbackFontWindow["AscFonts"], "FontPickerByCharacter">;
}): void => {
  const picker = AscFonts.FontPickerByCharacter;
  const pick = picker.getFontBySymbol;
  picker.getFontBySymbol = (char) => (char < 0x20 ? "" : pick.call(picker, char));
};

/** Woran die Engine die Breite eines Leerzeichens misst (word/Editor/Paragraph/TextShaper.js getEastAsiaEnWidth). */
const MEASURED = [0xe400, 0xac00];

/**
 * Merkt für das Messen von Leerzeichen keine Schrift vor. Fehlen die beiden Zeichen in der Schrift des Textes,
 * wären das zwei koreanische, 18 MB (#556). U+AC00 ist auch eine übliche Silbe: Steht sie im Text, hat die
 * Engine ihre Schrift schon dafür vorgemerkt. Ist die Schrift schon geladen, misst sie damit; sonst wäre ein
 * Leerzeichen neben koreanischem Text beim Tippen breiter als nach dem nächsten Öffnen.
 */
export const skipFontsForMeasuring = ({ AscFonts, AscCommon }: FallbackFontWindow): void => {
  const measurer = AscCommon.g_oTextMeasurer;
  const { FontPickerByCharacter: picker, MEASURE_FONTSIZE, NO_GRAPHEME } = AscFonts;
  const find = measurer.GetGraphemeByUnicode;
  const rangeOf = (char: number, ranges: SymbolRange[]) =>
    ranges.find(({ Start, End }) => Start <= char && char <= End);
  const isLoaded = (char: number) => {
    const range = rangeOf(char, picker.Ranges);
    return range !== undefined && !AscCommon.g_font_loader.CheckFontsNeedLoading([{ name: range.Name }]);
  };
  const isMissing = (char: number, name: string, style: number) => {
    measurer.SetFontInternal(name, MEASURE_FONTSIZE, style);
    return !measurer.m_oManager.m_pFont?.GetGIDByUnicode(char);
  };
  measurer.GetGraphemeByUnicode = (char, name, style) => {
    const isOnlyMeasured = MEASURED.includes(char) && !rangeOf(char, picker.UsedRanges) && !isLoaded(char);
    return isOnlyMeasured && isMissing(char, name, style)
      ? NO_GRAPHEME
      : find.call(measurer, char, name, style);
  };
};
