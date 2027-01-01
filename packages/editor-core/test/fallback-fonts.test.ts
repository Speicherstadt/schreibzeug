import { describe, expect, it } from "vitest";
import { skipFontsForControlCharacters, skipFontsForMeasuring } from "../src/fallback-fonts";

describe("skipFontsForControlCharacters", () => {
  it("finds a font for characters one can see, but none for a line break", () => {
    const picker = { getFontBySymbol: (char: number) => `Schrift für ${char}`, Ranges: [], UsedRanges: [] };
    skipFontsForControlCharacters({ AscFonts: { FontPickerByCharacter: picker } });
    expect([13, 10, 32, 65].map((char) => picker.getFontBySymbol(char))).toEqual([
      "",
      "",
      "Schrift für 32",
      "Schrift für 65",
    ]);
  });
});

describe("skipFontsForMeasuring", () => {
  const SYLLABLE = 0xac00;
  const NO_GRAPHEME = 0;
  /** Was die Engine für ein Zeichen misst, dessen Ersatzschrift sie sonst suchte (7), und wofür sie es tat. */
  const measured = (char: number, { ownGlyph = 0, picked = false, loaded = false } = {}) => {
    const asked: number[] = [];
    const g_oTextMeasurer = {
      m_oManager: { m_pFont: null as { GetGIDByUnicode(): number } | null },
      SetFontInternal: () => {
        g_oTextMeasurer.m_oManager.m_pFont = { GetGIDByUnicode: () => ownGlyph };
      },
      GetGraphemeByUnicode: (asking: number, _name: string, _style: number) => {
        asked.push(asking);
        return 7;
      },
    };
    const Ranges = [{ Start: SYLLABLE, End: 0xd7a3, Name: "NanumGothic" }];
    const UsedRanges = picked ? Ranges : [];
    const g_font_loader = { CheckFontsNeedLoading: () => !loaded };
    skipFontsForMeasuring({
      AscCommon: { g_oTextMeasurer, g_font_loader },
      AscFonts: {
        FontPickerByCharacter: { getFontBySymbol: () => "", Ranges, UsedRanges },
        MEASURE_FONTSIZE: 576,
        NO_GRAPHEME,
      },
    });
    return { grapheme: g_oTextMeasurer.GetGraphemeByUnicode(char, "Arial", 0), asked };
  };

  it.each([0xe400, SYLLABLE])("looks for no font for U+%s, which only measures a space", (char) => {
    expect(measured(char)).toEqual({ grapheme: NO_GRAPHEME, asked: [] });
  });

  it("measures with a font that has the character itself", () => {
    expect(measured(SYLLABLE, { ownGlyph: 5 }).grapheme).toBe(7);
  });

  it("finds the syllable when Korean text already has its font", () => {
    expect(measured(SYLLABLE, { picked: true }).grapheme).toBe(7);
  });

  it("measures with the Korean font when it is loaded anyway", () => {
    expect(measured(SYLLABLE, { loaded: true }).grapheme).toBe(7);
  });

  it("leaves every other character to the engine", () => {
    expect(measured(0x20)).toEqual({ grapheme: 7, asked: [0x20] });
  });
});
