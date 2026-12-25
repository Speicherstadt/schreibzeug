import type { PdfWindow } from "./pdf-types";

/**
 * Sucht für einen Zeilenumbruch und andere Steuerzeichen keine Schrift. Die Engine behandelt sie wie sichtbare
 * Zeichen (common/libfont/character.js getFontBySymbol) und holte nach dem ersten Enter in einem Formularfeld
 * eine koreanische, 9 MB. Die Taste, bei der das Feld das bemerkte, ging verloren (#551).
 */
export const skipFontsForControlCharacters = ({ AscFonts }: Pick<PdfWindow, "AscFonts">): void => {
  const picker = AscFonts.FontPickerByCharacter;
  const pick = picker.getFontBySymbol;
  picker.getFontBySymbol = (char) => (char < 0x20 ? "" : pick.call(picker, char));
};
