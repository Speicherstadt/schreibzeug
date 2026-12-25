/**
 * Welche Ersatzschriften die Engine vormerkt. Sie lädt eine, sobald in der Schrift des Textes ein Zeichen fehlt
 * (common/libfont/character.js), auch für Zeichen, die niemand sieht oder geschrieben hat.
 */

/** common/libfont/character.js `FontPickerByCharacter`. */
export type FontPicker = {
  getFontBySymbol(char: number): string;
  /** Die Bereiche, für die schon eine Schrift vorgemerkt ist. */
  UsedRanges: { Start: number; End: number }[];
};

/** common/libfont/textmeasurer.js. */
type TextMeasurer = {
  m_oManager: { m_pFont: { GetGIDByUnicode(char: number): number } | null };
  SetFontInternal(name: string, size: number, style: number): void;
  GetGraphemeByUnicode(char: number, fontName: string, fontStyle: number): number;
};

export type FallbackFontWindow = {
  AscFonts: { FontPickerByCharacter: FontPicker; MEASURE_FONTSIZE: number; NO_GRAPHEME: number };
  AscCommon: { g_oTextMeasurer: TextMeasurer };
};

/**
 * Sucht für einen Zeilenumbruch und andere Steuerzeichen keine Schrift. Die Engine holte dafür nach dem ersten
 * Enter in einem Formularfeld eine koreanische, 9 MB. Solange nahm das Feld keine Tasten an, und der nächste
 * Buchstabe fehlte (#551).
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
 * Engine ihre Schrift schon dafür vorgemerkt.
 */
export const skipFontsForMeasuring = ({ AscFonts, AscCommon }: FallbackFontWindow): void => {
  const measurer = AscCommon.g_oTextMeasurer;
  const { FontPickerByCharacter: picker, MEASURE_FONTSIZE, NO_GRAPHEME } = AscFonts;
  const find = measurer.GetGraphemeByUnicode;
  const isMissing = (char: number, name: string, style: number) => {
    measurer.SetFontInternal(name, MEASURE_FONTSIZE, style);
    return !measurer.m_oManager.m_pFont?.GetGIDByUnicode(char);
  };
  measurer.GetGraphemeByUnicode = (char, name, style) => {
    const isOnlyMeasured =
      MEASURED.includes(char) && !picker.UsedRanges.some(({ Start, End }) => Start <= char && char <= End);
    return isOnlyMeasured && isMissing(char, name, style)
      ? NO_GRAPHEME
      : find.call(measurer, char, name, style);
  };
};
