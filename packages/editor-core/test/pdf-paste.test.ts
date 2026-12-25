import { describe, expect, it } from "vitest";
import { pasteTextIntoFields } from "../src/pdf-paste";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";

/** common/clipboard_base.js `c_oAscClipboardDataFormat` */
const TEXT = 1;
const INTERNAL = 4;
const HTML = 8;
/** pdf/src/defines.js FIELD_TYPES */
const CHECKBOX = 29;
const TEXT_FIELD = 30;

type Open = { field?: number; textBox?: boolean; pages?: boolean; painting?: boolean };

/** Eine Engine, in der das offen ist; `entered` kam ins Feld, `pasted` ging an ihr eigenes Einfügen. */
const setUp = ({ field, textBox = false, pages = false, painting = false }: Open, areFontsLoaded = true) => {
  const entered: string[] = [];
  const pasted: unknown[][] = [];
  const steps: string[] = [];
  const waiting: Array<() => void> = [];
  const api = {
    getPDFDoc: () => ({
      Viewer: { canInteract: () => !painting, thumbnails: { isInFocus: pages } },
      activeForm: field === undefined ? null : { IsInForm: () => true, GetType: () => field },
      mouseDownAnnot: { IsFreeText: () => true, IsInTextBox: () => textBox },
      checkFonts: (_: string[], loaded: () => void) => {
        if (areFontsLoaded) return true;
        waiting.push(loaded);
        return false;
      },
      StartAction: (description: number) => steps.push(`start ${description}`),
      FinalizeAction: () => steps.push("end"),
    }),
    asc_PasteData: (...given: unknown[]) => pasted.push(given),
    asc_enterText: (codes: number[]) => entered.push(String.fromCodePoint(...codes)),
  } as unknown as PdfEngineApi;
  const win = {
    AscCommon: { c_oAscClipboardDataFormat: { Text: TEXT, HtmlElement: HTML } },
    AscDFH: { historydescription_Document_PasteHotKey: 159 },
    AscFonts: { FontPickerByCharacter: { getFontsByString: () => {} } },
    AscPDF: { FIELD_TYPES: { text: TEXT_FIELD, combobox: 31 } },
  } as unknown as PdfWindow;
  pasteTextIntoFields(win, api);
  return { api, entered, pasted, steps, waiting };
};

const html = (innerText: string) => ({ innerText }) as HTMLElement;
const FIELD = { field: TEXT_FIELD };

describe("pasteTextIntoFields", () => {
  it.each([
    ["LF", "eins\nzwei"],
    ["CRLF", "eins\r\nzwei"],
    ["CR", "eins\rzwei"],
    ["a line break at the end, as of a copied cell", "eins\r\nzwei\r\n"],
  ])("gives a field one character per line break with %s", (_, text) => {
    const { api, entered, steps } = setUp(FIELD);
    api.asc_PasteData(TEXT, text);
    expect(entered).toEqual(["eins\nzwei"]);
    expect(steps).toEqual(["start 159", "end"]);
  });

  it("keeps empty lines and characters beyond the first plane", () => {
    const { api, entered } = setUp({ textBox: true });
    api.asc_PasteData(TEXT, "eins\r\n\r\n😀");
    expect(entered).toEqual(["eins\n\n😀"]);
  });

  it("takes the text that comes with HTML, or the text in it", () => {
    const { api, entered, pasted } = setUp(FIELD);
    api.asc_PasteData(HTML, html("aus dem HTML"), null, "eins\nzwei");
    api.asc_PasteData(HTML, html("aus dem HTML"), null, "");
    expect(entered).toEqual(["eins\nzwei", "aus dem HTML"]);
    expect(pasted).toEqual([]);
  });

  it("never enters the engine's own format, only the text to it", () => {
    const { api, entered } = setUp(FIELD);
    api.asc_PasteData(INTERNAL, "UERGOzE=", null, "eins");
    api.asc_PasteData(INTERNAL, "UERGOzE=", null);
    expect(entered).toEqual(["eins"]);
  });

  it("waits for the fonts of the text, as a field takes none before", () => {
    const { api, entered, waiting } = setUp(FIELD, false);
    api.asc_PasteData(TEXT, "Привет");
    expect(entered).toEqual([]);
    for (const loaded of waiting) loaded();
    expect(entered).toEqual(["Привет"]);
  });

  it.each<[string, Open]>([
    ["nothing is open to write in", {}],
    ["the field is a check box", { field: CHECKBOX }],
    ["the page list has the focus", { ...FIELD, pages: true }],
    ["the engine is painting and will ask again", { ...FIELD, painting: true }],
  ])("leaves it to the engine when %s", (_, open) => {
    const { api, entered, pasted } = setUp(open);
    api.asc_PasteData(TEXT, "eins\nzwei");
    expect(pasted).toEqual([[TEXT, "eins\nzwei", undefined, undefined]]);
    expect(entered).toEqual([]);
  });
});
