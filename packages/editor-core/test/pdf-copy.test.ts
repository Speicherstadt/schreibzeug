import { describe, expect, it } from "vitest";
import { guardCopy } from "../src/pdf-copy";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";

/** common/clipboard_base.js `c_oAscClipboardDataFormat`: Text, Html und Internal. */
const TEXT = 1;
const ALL = 1 | 2 | 4;

type Field = { password?: boolean; inForm?: boolean; pages?: boolean } | null;

/** Eine Engine, die beim Kopieren den Verlauf abschaltet und dann abbricht, wie bei einer Markierung. */
const setUp = (field: Field, copies: boolean) => {
  const asked: number[] = [];
  const History = { TurnOffHistory: 0 };
  const g_oTableId = { m_bTurnOff: false };
  const api = {
    getPDFDoc: () => ({
      Viewer: { thumbnails: { isInFocus: field?.pages ?? false } },
      activeForm: field && {
        IsInForm: () => field.inForm ?? true,
        GetType: () => 0,
        ...(field.password === undefined ? {} : { IsPassword: () => field.password }),
      },
    }),
    asc_CheckCopy: (_: unknown, formats: number) => {
      asked.push(formats);
      if (copies) return;
      History.TurnOffHistory += 1;
      g_oTableId.m_bTurnOff = true;
      throw new Error("Copy");
    },
  } as unknown as PdfEngineApi;
  const AscCommon = { History, g_oTableId, c_oAscClipboardDataFormat: { Text: TEXT } };
  guardCopy({ AscCommon } as unknown as PdfWindow, api);
  return { api, asked, History, g_oTableId };
};

describe("guardCopy", () => {
  it("leaves the history as it was when the engine stops halfway, and lets the error through", () => {
    const { api, History, g_oTableId } = setUp(null, false);
    expect(() => api.asc_CheckCopy({}, ALL)).toThrow("Copy");
    expect(History.TurnOffHistory).toBe(0);
    expect(g_oTableId.m_bTurnOff).toBe(false);
  });

  it("does not switch on a history that was off before", () => {
    const { api, History, g_oTableId } = setUp(null, false);
    History.TurnOffHistory = 2;
    g_oTableId.m_bTurnOff = true;
    expect(() => api.asc_CheckCopy({}, ALL)).toThrow("Copy");
    expect(History.TurnOffHistory).toBe(2);
    expect(g_oTableId.m_bTurnOff).toBe(true);
  });

  it.each([
    ["everything outside a field", null, ALL],
    ["everything from a field nobody is filling in", { inForm: false }, ALL],
    ["everything from the page list, though a field is still open", { pages: true }, ALL],
    ["the text of a text field", { password: false }, TEXT],
    ["the text of a combo box, which knows no passwords", {}, TEXT],
    ["nothing from a password field", { password: true }, 0],
  ])("copies %s", (_, field, formats) => {
    const { api, asked } = setUp(field, true);
    api.asc_CheckCopy({}, ALL);
    expect(asked).toEqual([formats]);
  });
});
