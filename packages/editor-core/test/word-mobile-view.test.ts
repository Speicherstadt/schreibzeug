import { describe, expect, it } from "vitest";
import {
  changeDocumentSizes,
  createMobileViewCommands,
  documentFontSize,
  onPages,
  readingFontSize,
} from "../src/word-mobile-view";

/** word/Drawing/HtmlPage.js ReaderFontSizes */
const SIZES = [12, 14, 16, 18, 22, 28, 36, 48, 72];
const PHONE = { width: 393, pixelRatio: 2 };

/** The engine's switch between pages and the mobile view, with what was called in order. */
const fakeApi = (reader = false) => {
  const calls: string[] = [];
  let mode = reader;
  return {
    calls,
    api: {
      ChangeReaderMode: () => {
        mode = !mode;
        calls.push(mode ? "mobile view" : "pages");
      },
      asc_SetViewRulers: (show: boolean) => calls.push(show ? "rulers" : "no rulers"),
      zoomFitToWidth: () => calls.push("fit width"),
      WordControl: {
        IsReaderMode: () => mode,
        ReaderFontSizes: SIZES,
        ReaderFontSizeCur: 2,
        m_oLogicDocument: {
          RecalculateAllAtOnce: () => calls.push("lay out"),
          GetCurrentParagraph: () => null,
          GetDocPosType: () => 0,
          GetDrawingObjects: () => ({ getTargetDocContent: () => null, getMajorParaDrawing: () => null }),
          GetDocumentLayout: () => ({ GetFontScale: () => 1 }),
          Get_MailMergedDocument: () => null,
          FieldsManager: { GetAllFieldsByType: () => [] },
        },
      },
    },
  };
};

describe("mobile view", () => {
  it("switches only when it is not on yet, without rulers, at the screen's width", () => {
    const { api, calls } = fakeApi();
    const view = createMobileViewCommands(api, () => PHONE);
    view.set(true);
    view.set(true);
    expect(calls).toEqual(["mobile view", "no rulers", "fit width", "no rulers", "fit width"]);
    view.set(false);
    expect(calls.slice(-3)).toEqual(["pages", "rulers", "fit width"]);
  });

  it("lays the text out at a size to read as the view comes on, and keeps it while it stays on", () => {
    const { api } = fakeApi();
    const view = createMobileViewCommands(api, () => PHONE);
    view.set(true);
    expect(api.WordControl.ReaderFontSizes[api.WordControl.ReaderFontSizeCur]).toBe(22);
    api.WordControl.ReaderFontSizeCur = 3;
    view.set(true);
    expect(api.WordControl.ReaderFontSizeCur).toBe(3);
  });

  it("picks about the same text size on other screens", () => {
    expect(readingFontSize(SIZES, PHONE)).toBe(22);
    // Today's phones at the full density 3.5, as the engine drew them before the cap.
    expect(readingFontSize(SIZES, { width: 393, pixelRatio: 3.5 })).toBe(12);
    expect(readingFontSize(SIZES, { width: 360, pixelRatio: 2 })).toBe(22);
    expect(readingFontSize(SIZES, { width: 800, pixelRatio: 2 })).toBe(12);
    expect(readingFontSize(SIZES, { width: 393, pixelRatio: 1 })).toBe(48);
  });

  it("draws the PDF from the pages and comes back to the mobile view", () => {
    const { api, calls } = fakeApi(true);
    const drawn = onPages(api, () => {
      calls.push("draw");
      return "commands";
    });
    expect(drawn).toBe("commands");
    expect(calls).toEqual(["pages", "lay out", "draw", "mobile view"]);
  });

  it("draws at once where the pages show", () => {
    const { api, calls } = fakeApi(false);
    onPages(api, () => calls.push("draw"));
    expect(calls).toEqual(["draw"]);
  });

  describe("the document's font size", () => {
    type Drawing = "picture" | "shape" | "group" | "chart";

    /**
     * The view scales the text by `view`, the paragraph at the cursor by `paragraph`, drawings by 0.5.
     * `selected` is a drawing selected as a whole, `last` one that was selected before.
     */
    const scaled = (
      view: number,
      paragraph: number | null,
      { selected, last }: { selected?: Drawing; last?: Drawing } = {},
    ) => {
      const kind = selected ?? last;
      const drawing = kind && {
        IsPicture: () => kind === "picture",
        IsShape: () => kind === "shape",
        IsGroup: () => kind === "group",
        GetScaleCoefficient: () => 0.5,
      };
      return {
        GetDocPosType: () => (selected ? 3 : 0),
        GetDrawingObjects: () => ({
          getTargetDocContent: () => null,
          getMajorParaDrawing: () => drawing ?? null,
        }),
        GetCurrentParagraph: () =>
          paragraph === null ? null : { getLayoutFontSizeCoefficient: () => paragraph },
        GetDocumentLayout: () => ({ GetFontScale: () => view }),
      };
    };

    it("takes the mobile view's scale out of what the engine tells", () => {
      expect(documentFontSize(scaled(1.375, 1.375), 15.125)).toBe(11);
      expect(documentFontSize(scaled(3, 3), 31.5)).toBe(10.5);
    });

    it("uses the scale of the text box the cursor is in", () => {
      expect(documentFontSize(scaled(1.375, 0.2083), 24 * 0.2083)).toBe(24);
    });

    it("uses the drawing's scale where a text box or a group is selected as a whole", () => {
      expect(documentFontSize(scaled(1.375, 1.375, { selected: "shape" }), 12)).toBe(24);
      expect(documentFontSize(scaled(1.375, 1.375, { selected: "group" }), 12)).toBe(24);
    });

    it("uses the text around a selected picture, and none for a chart, whose text is not scaled", () => {
      expect(documentFontSize(scaled(1.375, 1.375, { selected: "picture" }), 15.125)).toBe(11);
      expect(documentFontSize(scaled(1.375, 1.375, { selected: "chart" }), 10)).toBe(10);
    });

    it("forgets the drawing once the cursor is back in the text", () => {
      expect(documentFontSize(scaled(1.375, 1.375, { last: "shape" }), 15.125)).toBe(11);
    });

    it("falls back to the view's scale where no paragraph is at the cursor", () => {
      expect(documentFontSize(scaled(1.375, null), 15.125)).toBe(11);
    });

    it("leaves the size as it is on the pages", () => {
      expect(documentFontSize(scaled(1, 1), 9.8765)).toBe(9.8765);
    });

    it("leaves out the rounding error of the scale", () => {
      expect(documentFontSize(scaled(0.875, 0.875), 11.1 * 0.875)).toBe(11.1);
    });
  });

  describe("changes the engine reckons from the size of the text", () => {
    /** word/Editor/Paragraph.js: the indent is kept as laid out until it is told to be worked out again. */
    const engine = (view: "Print" | "Read", { fails = false } = {}) => {
      const layouts = {
        Print: { scale: 1, IsReadMode: () => false },
        Read: { scale: 0.5, IsReadMode: () => true },
      };
      const document = { Layout: layouts[view], Layouts: layouts };
      const calls: string[] = [];
      const change = (name: string) =>
        function (this: { indent: number; laidOut: number | null }, step: number) {
          calls.push(name);
          if (fails) throw new Error("Engine");
          this.laidOut ??= this.indent * document.Layout.scale;
          this.indent = this.laidOut + step;
          return name;
        };
      const Paragraph = {
        prototype: {
          IncreaseDecreaseIndent: change("indent"),
          IncreaseDecreaseFontSize: change("size"),
          Add_Tab: change("tab"),
          Remove: change("remove"),
        },
      };
      changeDocumentSizes(Paragraph as unknown as Parameters<typeof changeDocumentSizes>[0]);
      const paragraph = {
        ...Paragraph.prototype,
        indent: 25,
        laidOut: (25 * document.Layout.scale) as number | null,
        runs: 0,
        atBegin: true,
        IsCursorAtBegin() {
          return this.atBegin;
        },
        GetLogicDocument: () => document,
        RecalcCompiledPr() {
          this.laidOut = null;
        },
        Recalc_RunsCompiledPr() {
          this.runs += 1;
        },
      };
      return { paragraph, document, layouts, calls };
    };

    it("take the document's sizes, not those on the screen, and leave the view as it is", () => {
      const { paragraph, document, layouts, calls } = engine("Read");
      expect(paragraph.IncreaseDecreaseIndent(12.5)).toBe("indent");
      expect(paragraph.indent).toBe(37.5);
      paragraph.IncreaseDecreaseFontSize(0);
      paragraph.Add_Tab(0);
      paragraph.Remove(0);
      expect(paragraph.indent).toBe(37.5);
      expect(calls).toEqual(["indent", "size", "tab", "remove"]);
      expect(document.Layout).toBe(layouts.Read);
      // Worked out again for the view, or the paragraph would stay as small as on the page.
      expect(paragraph.laidOut).toBeNull();
    });

    it("leave Backspace within the text as it is, for it changes no size there", () => {
      const { paragraph } = engine("Read");
      paragraph.atBegin = false;
      expect(paragraph.Remove(0)).toBe("remove");
      expect(paragraph.runs).toBe(0);
    });

    it("comes back to the view when the engine throws", () => {
      const { paragraph, document, layouts } = engine("Read", { fails: true });
      expect(() => paragraph.Remove(0)).toThrow("Engine");
      expect(document.Layout).toBe(layouts.Read);
    });

    it("leaves the engine alone on the pages", () => {
      const { paragraph } = engine("Print");
      paragraph.IncreaseDecreaseIndent(12.5);
      expect(paragraph.indent).toBe(37.5);
      expect(paragraph.runs).toBe(0);
    });
  });
});
