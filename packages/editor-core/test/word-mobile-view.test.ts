import { describe, expect, it } from "vitest";
import type { SelectedDrawings } from "../src/drawing-font-size";
import {
  changeDocumentSizes,
  changeOnPages,
  changeTableIndent,
  createMobileViewCommands,
  documentFontSize,
  forgetSizesOnUndo,
  onPages,
  readingFontSize,
  updateFieldsOnPages,
} from "../src/word-mobile-view";
import { NOTHING_SELECTED } from "./fake-engine";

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
      zoomFitToPage: () => calls.push("fit page"),
      zoom: (percent: number) => calls.push(`zoom to ${percent}`),
      WordControl: {
        IsReaderMode: () => mode,
        ReaderFontSizes: SIZES,
        ReaderFontSizeCur: 2,
        m_dScrollX: 30,
        m_dScrollY: 700,
        m_nZoomValue: 150,
        m_nZoomType: 1,
        CalculateDocumentSize: () => calls.push("measure"),
        m_oScrollHorApi: { scrollToX: (x: number) => calls.push(`scroll right to ${x}`) },
        m_oScrollVerApi: { scrollToY: (y: number) => calls.push(`scroll to ${y}`) },
        m_oLogicDocument: {
          RecalculateAllAtOnce: () => calls.push("lay out"),
          Layout: { IsReadMode: () => false },
          Layouts: { Print: { IsReadMode: () => false } },
          GetCalculatedTextPr: () => null,
          IsDrawingSelected: () => false,
          DrawingObjects: NOTHING_SELECTED,
          Controller: { GetCalculatedTextPr: () => null, GetCurrentTopDocContent: () => null },
          GetAllParagraphs: () => [],
          GetAllTables: () => [],
          UpdateFields: () => calls.push("update fields"),
          GetAllFields: (): unknown[] => [],
          GetSelectedElementsInfo: () => ({ GetComplexFields: (): unknown[] => [] }),
          UpdateAfterUndoRedo: () => calls.push("lay out what was undone"),
          IsTextSelectionUse: () => false,
          MoveCursorRight: () => {},
          Get_MailMergedDocument: () => null,
          FieldsManager: { GetAllFieldsByType: () => [] },
          SearchEngine: { Replace: () => true },
          Search: () => ({ Count: 0 }),
          CollaborativeEditing: { Get_GlobalLock: () => false, _PostUndo: () => {} },
          History: { Points: [], Index: -1 },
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

  it("makes a change on the pages, and what it took out forgets their sizes", () => {
    const { api, calls } = fakeApi(true);
    const part = (name: string, stays: boolean) => ({
      IsUseInDocument: () => stays,
      RecalcCompiledPr: () => calls.push(`forget ${name}`),
      Recalc_RunsCompiledPr: () => calls.push(`forget runs of ${name}`),
      Recalc_CompiledPr2: () => calls.push(`forget ${name}`),
    });
    const document = Object.assign(api.WordControl.m_oLogicDocument, {
      GetAllParagraphs: () => [part("old paragraph", false), part("paragraph", true)],
      GetAllTables: () => [part("old table", false), part("table", true)],
    });
    const done = changeOnPages(
      { ...api, WordControl: { ...api.WordControl, m_oLogicDocument: document } },
      () => {
        calls.push("change");
        return "done";
      },
    );
    expect(done).toBe("done");
    expect(calls).toEqual([
      "pages",
      "lay out",
      "change",
      "mobile view",
      "forget old paragraph",
      "forget runs of old paragraph",
      "forget old table",
      "lay out",
      "measure",
      "scroll right to 30",
      "scroll to 700",
    ]);
  });

  it("updates the fields on the pages with F9, too", () => {
    const { api, calls } = fakeApi(true);
    const document = api.WordControl.m_oLogicDocument;
    updateFieldsOnPages(api, document);
    document.UpdateFields();
    // Ohne Feld ändert sich nichts, also wird auch nichts gesetzt.
    expect(calls.splice(0)).toEqual(["update fields"]);
    const onPagesFirst = ["pages", "lay out", "update fields", "mobile view"];
    document.GetSelectedElementsInfo = () => ({ GetComplexFields: () => ["at the cursor"] });
    document.UpdateFields();
    expect(calls.splice(0).slice(0, 4)).toEqual(onPagesFirst);
    document.GetSelectedElementsInfo = () => ({ GetComplexFields: () => [] });
    document.GetAllFields = () => ["selected"];
    document.UpdateFields();
    expect(calls.slice(0, 4)).toEqual(onPagesFirst);
  });

  it("comes back at the zoom that was chosen, or fits the page as before", () => {
    for (const [type, zoomed] of [
      [0, ["zoom to 150"]],
      [1, []],
      [2, ["fit page"]],
    ] as const) {
      const { api, calls } = fakeApi(true);
      api.WordControl.m_nZoomType = type;
      changeOnPages(api, () => {
        api.WordControl.m_nZoomType = 1;
        api.WordControl.m_nZoomValue = 90;
      });
      const shownAgain = calls.slice(calls.lastIndexOf("mobile view") + 1);
      expect(shownAgain).toEqual(["lay out", ...zoomed, "measure", "scroll right to 30", "scroll to 700"]);
    }
  });

  it("works out again what Undo changes in the mobile view, each paragraph once", () => {
    const calls: string[] = [];
    const paragraph = {
      Content: [
        { SetParagraph: (to: object) => calls.push(to === paragraph ? "in paragraph" : "elsewhere") },
      ],
      IsUseInDocument: () => true,
      RecalcCompiledPr: (): unknown => calls.push("forget"),
      Recalc_RunsCompiledPr: () => calls.push("forget runs"),
    };
    const inText = { GetClass: () => ({ GetParagraph: () => paragraph }) };
    const changes = [inText, inText, { GetClass: () => ({}) }, { GetClass: () => null }];
    const mode = { read: true };
    const document = {
      Layout: { IsReadMode: () => mode.read },
      UpdateAfterUndoRedo: (undone: unknown[]) => void calls.push(`lay out ${undone.length}`),
      CollaborativeEditing: {
        _PostUndo: (_state: unknown, undone: unknown[]) => void calls.push(`lay out shared ${undone.length}`),
      },
    };
    forgetSizesOnUndo(document);
    document.UpdateAfterUndoRedo(changes);
    expect(calls.splice(0)).toEqual(["in paragraph", "forget", "forget runs", "lay out 4"]);
    document.CollaborativeEditing._PostUndo({}, changes);
    expect(calls.splice(0)).toEqual(["in paragraph", "forget", "forget runs", "lay out shared 4"]);
    mode.read = false;
    document.UpdateAfterUndoRedo(changes);
    expect(calls).toEqual(["lay out 4"]);
  });

  it("makes a change at once where the pages show", () => {
    const { api, calls } = fakeApi(false);
    changeOnPages(api, () => calls.push("change"));
    expect(calls).toEqual(["change"]);
  });

  it("draws at once where the pages show", () => {
    const { api, calls } = fakeApi(false);
    onPages(api, () => calls.push("draw"));
    expect(calls).toEqual(["draw"]);
  });

  describe("the document's font size", () => {
    /** Runs keep the size they were laid out with (word/Editor/Run.js); the engine tells one only where all agree. */
    const engine = (
      sizes: number[],
      view: "Print" | "Read" = "Read",
      selected: readonly [from: number, to: number] | null = null,
    ) => {
      const layouts = {
        Print: { scale: 1, IsReadMode: () => false },
        Read: { scale: 1.375, IsReadMode: () => true },
      };
      type Run = { size: number; kept: { FontSize: number } };
      const ParaRun = {
        prototype: {
          Get_CompiledPr(this: Run) {
            return this.kept;
          },
          Internal_Compile_Pr(this: Run) {
            return { FontSize: this.size * document.Layout.scale };
          },
        },
      };
      const runs = sizes.map((size) =>
        Object.assign(Object.create(ParaRun.prototype), { size, kept: { FontSize: size * 1.375 } }),
      );
      const document = {
        Layout: layouts[view],
        Layouts: layouts,
        IsDrawingSelected: () => false,
        DrawingObjects: { ...NOTHING_SELECTED } as SelectedDrawings,
        Controller: {
          GetCalculatedTextPr: (): { FontSize?: number } => ({}),
          GetCurrentTopDocContent: () => ({
            Selection: { Use: selected !== null, StartPos: selected?.[0] ?? 0, EndPos: selected?.[1] ?? 0 },
            Content: [false, true, false].map((isTable) => ({ IsTable: () => isTable })),
          }),
        },
        GetAllParagraphs: () => [],
        GetAllTables: () => [],
        GetCalculatedTextPr: (): { FontSize?: number } => {
          const told = new Set(runs.map((run) => run.Get_CompiledPr(false).FontSize));
          return told.size === 1 ? { FontSize: [...told][0] as number } : {};
        },
      };
      const sizeOf = (shown: number) =>
        documentFontSize(
          { ParaRun, CTextPr: { prototype: {} } } as unknown as Parameters<typeof documentFontSize>[0],
          document,
          shown,
        );
      return { ParaRun, document, layouts, runs, sizeOf };
    };

    it("is worked out for the page, whatever the mobile view shows", () => {
      expect(engine([11, 11]).sizeOf(15.125)).toBe(11);
      expect(engine([10.5]).sizeOf(14.4375)).toBe(10.5);
    });

    it("is that of the drawing's text where one is selected, not of the text around it", () => {
      const { document, sizeOf } = engine([11]);
      document.IsDrawingSelected = () => true;
      document.DrawingObjects.getParagraphTextPr = () => ({ FontSize: 24 * document.Layout.scale });
      expect(sizeOf(12)).toBe(24);
    });

    it("is none where the selection has several", () => {
      expect(engine([11, 20]).sizeOf(15.125)).toBeNull();
    });

    it("leaves the view as it is", () => {
      const { ParaRun, document, layouts, runs, sizeOf } = engine([11]);
      const { Get_CompiledPr } = ParaRun.prototype;
      sizeOf(15.125);
      expect(document.Layout).toBe(layouts.Read);
      expect(ParaRun.prototype.Get_CompiledPr).toBe(Get_CompiledPr);
      expect(runs[0].kept.FontSize).toBe(15.125);
    });

    it("leaves the view as it is when the engine throws, too", () => {
      const { ParaRun, document, layouts, sizeOf } = engine([11]);
      const { Get_CompiledPr } = ParaRun.prototype;
      document.GetCalculatedTextPr = () => {
        throw new Error("Engine");
      };
      expect(() => sizeOf(15.125)).toThrow("Engine");
      expect(document.Layout).toBe(layouts.Read);
      expect(ParaRun.prototype.Get_CompiledPr).toBe(Get_CompiledPr);
    });

    it.each([
      ["with a table, from top to bottom", [0, 2], null],
      ["with a table, from bottom to top", [2, 0], null],
      ["within the table", [1, 1], 11],
      ["none", null, 11],
    ] as const)("on the pages, selected %s", (_name, selected, expected) => {
      expect(engine([11], "Print", selected).sizeOf(11)).toBe(expected);
    });

    it("is what the engine tells on the pages", () => {
      expect(engine([11], "Print").sizeOf(9.8765)).toBe(9.8765);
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
          ApplyNumPr: change("list"),
          RemoveNumPr: change("no list"),
        },
      };
      changeDocumentSizes(Paragraph as unknown as Parameters<typeof changeDocumentSizes>[0]);
      const paragraph = {
        ...Paragraph.prototype,
        indent: 25,
        laidOut: (25 * document.Layout.scale) as number | null,
        runs: 0,
        atBegin: true,
        selected: false,
        IsSelectionUse() {
          return this.selected;
        },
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
      paragraph.ApplyNumPr(0);
      paragraph.RemoveNumPr(0);
      expect(paragraph.indent).toBe(37.5);
      expect(calls).toEqual(["indent", "size", "tab", "remove", "list", "no list"]);
      expect(document.Layout).toBe(layouts.Read);
      // Worked out again for the view, or the paragraph would stay as small as on the page.
      expect(paragraph.laidOut).toBeNull();
    });

    it("leave Backspace within the text as it is, for it changes no size there", () => {
      const { paragraph } = engine("Read");
      paragraph.atBegin = false;
      expect(paragraph.Remove(0)).toBe("remove");
      // Beim Aktualisieren eines Felds wirft die Frage nach dem Cursor (sdkjs isHiddenComplexField).
      paragraph.selected = true;
      paragraph.IsCursorAtBegin = () => {
        throw new Error("Engine");
      };
      expect(paragraph.Remove(0)).toBe("remove");
      expect(paragraph.runs).toBe(0);
    });

    it("comes back to the view when the engine throws", () => {
      const { paragraph, document, layouts } = engine("Read", { fails: true });
      expect(() => paragraph.Remove(0)).toThrow("Engine");
      expect(document.Layout).toBe(layouts.Read);
    });

    it("let Tab go as far as the page is wide, not the screen", () => {
      const { paragraph, document } = engine("Read");
      const section = { width: 160 };
      const edges = (_page: number, _isHeaderFooter?: boolean, given?: object) => given ?? { width: 95 };
      const seen: object[] = [];
      const Tab = { ...document, Get_PageFields: edges };
      const Paragraph = { prototype: { Add_Tab: () => seen.push(Tab.Get_PageFields(0, false)) } };
      changeDocumentSizes(Paragraph as unknown as Parameters<typeof changeDocumentSizes>[0]);
      const inText = { ...paragraph, ...Paragraph.prototype, GetLogicDocument: () => Tab };
      Object.assign(inText, { Get_SectPr: () => section }).Add_Tab();
      // Ohne Abschnitt, etwa in einem gelösten Absatz, bleibt es bei dem der Engine.
      Object.assign(inText, { Get_SectPr: () => null }).Add_Tab();
      expect(seen).toEqual([section, { width: 95 }]);
      expect(Tab.Get_PageFields).toBe(edges);
    });

    it("indent a table by the document's sizes where cells are selected, else leave it to the text", () => {
      const { document, layouts } = engine("Read");
      const Table = {
        prototype: {
          IncreaseDecreaseIndent(this: { indent: number; laidOut: number | null }) {
            this.laidOut ??= this.indent * document.Layout.scale;
            this.indent = this.laidOut + 12.5;
          },
        },
      };
      changeTableIndent(Table as unknown as Parameters<typeof changeTableIndent>[0]);
      const table = (isCellSelection: boolean) => ({
        ...Table.prototype,
        indent: 25,
        laidOut: 12.5 as number | null,
        GetLogicDocument: () => document,
        IsCellSelection: () => isCellSelection,
        Recalc_CompiledPr2() {
          this.laidOut = null;
        },
      });
      const [selected, withCursor] = [table(true), table(false)];
      selected.IncreaseDecreaseIndent();
      expect([selected.indent, selected.laidOut]).toEqual([37.5, null]);
      withCursor.IncreaseDecreaseIndent();
      expect(withCursor.laidOut).toBe(12.5);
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
