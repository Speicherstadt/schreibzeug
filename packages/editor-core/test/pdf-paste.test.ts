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
const setUp = (
  { field, textBox = false, pages = false, painting = false }: Open,
  room = Number.POSITIVE_INFINITY,
) => {
  const entered: string[] = [];
  const pasted: unknown[][] = [];
  const steps: string[] = [];
  const fontsFor: string[] = [];
  const waiting: Array<() => void> = [];
  const restored: unknown[] = [];
  const selection = { marked: true };
  const activeForm = {
    IsInForm: () => true,
    GetType: () => field,
    IsDoNotScroll: () => room !== Number.POSITIVE_INFINITY,
    content: {
      GetSelectionState: () => selection,
      SetSelectionState: (state: unknown) => restored.push(state),
    },
    EnterText: (codes: number[]) => {
      const text = String.fromCodePoint(...codes);
      if (text.split("\n").length > room) return false;
      entered.push(text);
      return true;
    },
  };
  // Wie zu zweit: Das erste asc_enterText fragt nach der Sperre, bis zur Antwort geht kein weiteres.
  const lock = { asked: false };
  const doc = { BlurActiveObject: () => void steps.push("leave") };
  const api = {
    getPDFDoc: () =>
      Object.assign(doc, {
        Viewer: { canInteract: () => !painting, thumbnails: { isInFocus: pages } },
        activeForm: field === undefined ? null : activeForm,
        mouseDownAnnot: { IsFreeText: () => true, IsInTextBox: () => textBox },
        StartAction: (description: number) => steps.push(`start ${description}`),
        FinalizeAction: () => steps.push("end"),
      }),
    asc_PasteData: (...given: unknown[]) => pasted.push(given),
    pre_Paste: (_: string[], __: string[], loaded: () => void) => waiting.push(loaded),
    asc_enterText: (codes: number[]) => {
      if (lock.asked) return false;
      lock.asked = true;
      return activeForm.EnterText(codes);
    },
  } as unknown as PdfEngineApi;
  const win = {
    AscCommon: {
      c_oAscClipboardDataFormat: { Text: TEXT, HtmlElement: HTML },
      History: {
        Is_LastPointEmpty: () => true,
        Remove_LastPoint: () => steps.push("remove"),
        Create_NewPoint: (description: number) => steps.push(`again ${description}`),
      },
    },
    AscDFH: { historydescription_Document_PasteHotKey: 159 },
    AscFonts: { FontPickerByCharacter: { getFontsByString: (text: string) => fontsFor.push(text) } },
    AscPDF: { FIELD_TYPES: { text: TEXT_FIELD, combobox: 31 } },
  } as unknown as PdfWindow;
  pasteTextIntoFields(win, api);
  const paste = (...given: Parameters<PdfEngineApi["asc_PasteData"]>) => {
    api.asc_PasteData(...given);
    for (const loaded of waiting.splice(0)) {
      lock.asked = false;
      loaded();
    }
  };
  const fontsArrive = () => {
    for (const loaded of waiting.splice(0)) loaded();
  };
  return { api, doc, fontsArrive, paste, entered, pasted, steps, fontsFor, restored, selection };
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
    const { paste, entered, steps } = setUp(FIELD);
    paste(TEXT, text);
    expect(entered).toEqual(["eins\nzwei"]);
    expect(steps).toEqual(["start 159", "end"]);
  });

  it("keeps empty lines and characters beyond the first plane", () => {
    const { paste, entered } = setUp({ textBox: true });
    paste(TEXT, "eins\r\n\r\n😀");
    expect(entered).toEqual(["eins\n\n😀"]);
  });

  it("takes the text that comes with HTML, or the text in it", () => {
    const { paste, entered, pasted } = setUp(FIELD);
    paste(HTML, html("aus dem HTML"), null, "eins\nzwei");
    paste(HTML, html("aus dem HTML"), null, "");
    expect(entered).toEqual(["eins\nzwei", "aus dem HTML"]);
    expect(pasted).toEqual([]);
  });

  it("never enters the engine's own format: only the text to it, or the engine puts it on the page", () => {
    const { paste, entered, pasted } = setUp(FIELD);
    paste(INTERNAL, "UERGOzE=", null, "eins");
    expect(pasted).toEqual([]);
    paste(INTERNAL, "UERGOzE=", null);
    expect(entered).toEqual(["eins"]);
    expect(pasted).toEqual([[INTERNAL, "UERGOzE=", null, undefined]]);
  });

  it("asks for the fonts of the text and enters it once they are there", () => {
    const { api, paste, entered, fontsFor } = setUp(FIELD);
    api.asc_PasteData(TEXT, "Привет");
    expect(fontsFor).toEqual(["Привет"]);
    expect(entered).toEqual([]);
    paste(TEXT, "日本");
    expect(entered).toEqual(["Привет", "日本"]);
  });

  it("puts everything in one line when the field has no room for the lines", () => {
    const { paste, entered, steps, restored, selection } = setUp(FIELD, 2);
    paste(TEXT, "eins\nzwei\ndrei");
    expect(entered).toEqual(["eins zwei drei"]);
    expect(steps).toEqual(["start 159", "remove", "again 159", "end"]);
    expect(restored).toEqual([selection]);
    paste(TEXT, "vier\nfünf");
    expect(entered).toEqual(["eins zwei drei", "vier\nfünf"]);
  });

  it("hands over the text of HTML while the engine is painting, as the HTML is hidden after it", () => {
    const { paste, entered, pasted } = setUp({ ...FIELD, painting: true });
    paste(HTML, html("eins\nzwei"), null, "");
    expect(pasted).toEqual([[TEXT, "eins\nzwei"]]);
    expect(entered).toEqual([]);
  });

  it.each<[string, Open]>([
    ["nothing is open to write in", {}],
    ["the field is a check box", { field: CHECKBOX }],
    ["the page list has the focus", { ...FIELD, pages: true }],
  ])("leaves it to the engine when %s", (_, open) => {
    const { paste, entered, pasted } = setUp(open);
    paste(TEXT, "eins\nzwei");
    expect(pasted).toEqual([[TEXT, "eins\nzwei", undefined, undefined]]);
    expect(entered).toEqual([]);
  });

  it("enters text whose font still loads when the field is left, and only once", () => {
    const { api, doc, fontsArrive, entered, steps } = setUp(FIELD);
    api.asc_PasteData(TEXT, "日本");
    doc.BlurActiveObject();
    expect(entered).toEqual(["日本"]);
    expect(steps).toEqual(["start 159", "end", "leave"]);
    fontsArrive();
    doc.BlurActiveObject();
    expect(entered).toEqual(["日本"]);
  });
});
