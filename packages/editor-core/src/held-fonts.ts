/** Schriften, auf die Getipptes wartet (held-input.ts). */

/** common/libfont/character.js: sucht zu Zeichen die Schrift und lädt sie. */
export type HeldInputFonts = {
  AscFonts: {
    FontPickerByCharacter: {
      checkTextLight(codes: number[], isCodes: true): boolean;
      loadFonts(context: null, callback: () => void): void;
      /** Was die Engine nach dem Laden selbst nachholt, etwa den Text der Formelleiste. */
      CallbackObj: { _callback: unknown };
    };
  };
};

/** Lädt einmal die Schriften, die den Zeichen fehlen; true, solange die Eingabe darauf warten muss. */
export const asksForFonts = (
  win: HeldInputFonts,
  held: { fontsAsked?: boolean },
  codes: number[],
): boolean => {
  const fonts = win.AscFonts.FontPickerByCharacter;
  if (held.fontsAsked || codes.length === 0 || !fonts.checkTextLight(codes, true)) return false;
  held.fontsAsked = true;
  // Das ist selbst eine Aktion, deren Ende die Engine meldet.
  fonts.loadFonts(null, () => {});
  return true;
};

export const codesOf = (text: string) => [...text].map((char) => char.codePointAt(0) as number);
