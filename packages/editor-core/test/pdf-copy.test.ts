import { describe, expect, it } from "vitest";
import { guardCopy } from "../src/pdf-copy";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";

/** common/clipboard_base.js `c_oAscClipboardDataFormat`: Text, Html und Internal. */
const TEXT = 1;
const ALL = 1 | 2 | 4;
/** pdf/src/defines.js ANNOTATIONS_TYPES */
const TYPES = { Square: 4, Highlight: 8, Underline: 9, Strikeout: 11 };

type Active = { field?: { password?: boolean; inForm?: boolean }; mark?: number; pages?: boolean };

/** Eine Engine, die `text` kopiert; ohne `text` schaltet sie den Verlauf ab und bricht dann ab. */
const setUp = ({ field, mark, pages = false }: Active, text: string | null = "Berger") => {
  const asked: number[] = [];
  const copied: string[] = [];
  const cuts: string[] = [];
  const History = { TurnOffHistory: 0 };
  const g_oTableId = { m_bTurnOff: false };
  const api = {
    getPDFDoc: () => ({
      Viewer: { thumbnails: { isInFocus: pages } },
      activeForm: field
        ? {
            IsInForm: () => field.inForm ?? true,
            ...(field.password === undefined ? {} : { IsPassword: () => field.password }),
          }
        : null,
      mouseDownAnnot: mark === undefined ? null : { GetType: () => mark },
    }),
    asc_CheckCopy: (clipboard: { pushData(format: number, data: string): void }, formats: number) => {
      asked.push(formats);
      if (text !== null) return clipboard.pushData(TEXT, text);
      History.TurnOffHistory += 1;
      g_oTableId.m_bTurnOff = true;
      throw new Error("Copy");
    },
    asc_SelectionCut: () => cuts.push("cut"),
  } as unknown as PdfEngineApi;
  const AscCommon = { History, g_oTableId, c_oAscClipboardDataFormat: { Text: TEXT } };
  guardCopy({ AscCommon, AscPDF: { ANNOTATIONS_TYPES: TYPES } } as unknown as PdfWindow, api);
  const copy = () => api.asc_CheckCopy({ pushData: (_, data) => copied.push(data) }, ALL);
  return { api, asked, copied, cuts, copy, History, g_oTableId };
};

describe("guardCopy", () => {
  it("leaves the history as it was when the engine stops halfway", () => {
    const { copy, History, g_oTableId } = setUp({}, null);
    expect(copy).toThrow("Copy");
    expect(History.TurnOffHistory).toBe(0);
    expect(g_oTableId.m_bTurnOff).toBe(false);
  });

  it("does not switch on a history that was off before", () => {
    const { copy, History, g_oTableId } = setUp({}, null);
    History.TurnOffHistory = 2;
    g_oTableId.m_bTurnOff = true;
    expect(copy).toThrow("Copy");
    expect(History.TurnOffHistory).toBe(2);
    expect(g_oTableId.m_bTurnOff).toBe(true);
  });

  it.each<[string, Active, number[]]>([
    ["everything outside a field", {}, [ALL]],
    ["everything of a shape", { mark: TYPES.Square }, [ALL]],
    ["everything from a field nobody is filling in", { field: { inForm: false } }, [ALL]],
    ["everything from the page list, though a field is still open", { field: {}, pages: true }, [ALL]],
    ["the text of a text field", { field: { password: false } }, [TEXT]],
    ["the text of a combo box, which knows no passwords", { field: {} }, [TEXT]],
    ["nothing from a password field", { field: { password: true } }, []],
    ["nothing of a highlight", { mark: TYPES.Highlight }, []],
    ["nothing of an underline", { mark: TYPES.Underline }, []],
    ["nothing of a strikeout", { mark: TYPES.Strikeout }, []],
  ])("copies %s, and cuts only what it copies", (_, active, formats) => {
    const { api, asked, cuts, copy } = setUp(active);
    copy();
    api.asc_SelectionCut();
    expect(asked).toEqual(formats);
    expect(cuts).toHaveLength(formats.length);
  });

  it.each([
    ["Anna Berger\r\n", "Anna Berger"],
    ["eins\rzwei", "eins\nzwei"],
    ["eins\r\nzwei\r\n", "eins\nzwei"],
  ])("gives the text of a field ordinary line breaks: %j", (text, expected) => {
    const { copy, copied } = setUp({ field: {} }, text);
    copy();
    expect(copied).toEqual([expected]);
  });

  it("leaves other text as the engine gives it", () => {
    const { copy, copied } = setUp({}, "eins\r\nzwei\r\n");
    copy();
    expect(copied).toEqual(["eins\r\nzwei\r\n"]);
  });
});
