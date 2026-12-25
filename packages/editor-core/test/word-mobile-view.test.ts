import { describe, expect, it } from "vitest";
import {
  changeDocumentSizes,
  changeOnPages,
  createMobileViewCommands,
  documentFontSize,
  dragTableOnPages,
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
          Layout: { IsReadMode: () => false },
          Layouts: { Print: { IsReadMode: () => false } },
          GetCalculatedTextPr: () => null,
          GetDocPosType: () => 0,
          Controller: { GetCalculatedTextPr: () => null },
          GetAllParagraphs: () => [],
          GetAllTables: () => [],
          IsTextSelectionUse: () => false,
          MoveCursorRight: () => {},
          Get_MailMergedDocument: () => null,
          FieldsManager: { GetAllFieldsByType: () => [] },
          SearchEngine: { Replace: () => true },
          CollaborativeEditing: { Get_GlobalLock: () => false },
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
    ]);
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
    const engine = (sizes: number[], view: "Print" | "Read" = "Read") => {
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
        GetDocPosType: () => 0,
        Controller: { GetCalculatedTextPr: (): { FontSize?: number } => ({}) },
        GetAllParagraphs: () => [],
        GetAllTables: () => [],
        GetCalculatedTextPr: (): { FontSize?: number } => {
          const told = new Set(runs.map((run) => run.Get_CompiledPr(false).FontSize));
          return told.size === 1 ? { FontSize: [...told][0] as number } : {};
        },
      };
      const sizeOf = (shown: number) =>
        documentFontSize(ParaRun as unknown as Parameters<typeof documentFontSize>[0], document, shown);
      return { ParaRun, document, layouts, runs, sizeOf };
    };

    it("is worked out for the page, whatever the mobile view shows", () => {
      expect(engine([11, 11]).sizeOf(15.125)).toBe(11);
      expect(engine([10.5]).sizeOf(14.4375)).toBe(10.5);
    });

    it("is that of the drawing's text where one is selected, not of the text around it", () => {
      const { document, sizeOf } = engine([11]);
      document.GetDocPosType = () => 3;
      document.Controller.GetCalculatedTextPr = () => ({ FontSize: 24 * document.Layout.scale });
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

  describe("dragging a table's handle", () => {
    /** word/Editor/Table.js: rows are counted from the first one on a page; on the screen the third starts one. */
    const engine = (reader: boolean) => {
      const { api, calls } = fakeApi(reader);
      const markup = (page: number) => {
        const [cols, firstRows, height] = api.WordControl.IsReaderMode()
          ? [[40, 40], [0, 2], 6]
          : [[80, 60], [0], 5];
        const rows = [0, 1, 2, 3].slice(firstRows[page], firstRows[page + 1]);
        return {
          Internal: { RowIndex: 0, CellIndex: 0, PageNum: page },
          Cols: [...cols],
          Rows: rows.map(() => ({ Y: 0, H: height })),
          CreateDublicate: () => markup(page),
        };
      };
      const written: unknown[] = [];
      const Table = {
        prototype: {
          Update_TableMarkupFromRuler(to: ReturnType<typeof markup>, isColumn: boolean, index: number) {
            calls.push("drag");
            written.push({ sizes: isColumn ? to.Cols : to.Rows.map(({ H }) => H), index });
          },
        },
      };
      dragTableOnPages(api, Table as unknown as Parameters<typeof dragTableOnPages>[1]);
      const table = {
        ...Table.prototype,
        Markup: markup(0),
        get Pages() {
          return api.WordControl.IsReaderMode() ? [{ FirstRow: 0 }, { FirstRow: 2 }] : [{ FirstRow: 0 }];
        },
        private_UpdateTableMarkup(_row: number, _cell: number, page: number) {
          this.Markup = markup(page);
        },
      };
      return { table, markup, written, calls };
    };

    it("makes the column as many times wider on the page, and keeps the others", () => {
      const { table, markup, written, calls } = engine(true);
      const to = markup(0);
      to.Cols[0] = 50;
      table.Update_TableMarkupFromRuler(to, true, 1);
      expect(written).toEqual([{ sizes: [100, 60], index: 1 }]);
      expect(calls).toEqual(["pages", "lay out", "drag", "mobile view"]);
    });

    it("finds the row where the page has it", () => {
      const { table, markup, written } = engine(true);
      table.private_UpdateTableMarkup(3, 0, 1);
      const to = markup(1);
      to.Rows[1] = { Y: 0, H: 12 };
      table.Update_TableMarkupFromRuler(to, false, 2);
      expect(written).toEqual([{ sizes: [5, 5, 5, 10], index: 4 }]);
    });

    it("leaves the engine alone on the pages", () => {
      const { table, markup, written, calls } = engine(false);
      const to = markup(0);
      to.Cols[0] = 90;
      table.Update_TableMarkupFromRuler(to, true, 1);
      expect(written).toEqual([{ sizes: [90, 60], index: 1 }]);
      expect(calls).toEqual(["drag"]);
    });
  });
});
