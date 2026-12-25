import { describe, expect, it } from "vitest";
import { drawingFontSize, type SelectedDrawings, type TextClasses } from "../src/drawing-font-size";
import { NOTHING_SELECTED } from "./fake-engine";

type Run = { drawn: { FontSize: number }; Get_CompiledPr(copy: boolean): { FontSize: number } };
type Check = (run: Run) => boolean;

/** word/Editor/Run.js, Styles.js and FontCalculator.js, as far as they work out a font size. */
const engine = (scale = 1) => {
  class CTextPr {
    constructor(public FontSize: number) {}
    CheckFontScale() {
      this.FontSize *= scale;
    }
  }
  class ParaRun {
    drawn: CTextPr;
    constructor(readonly stored: number) {
      this.drawn = this.Internal_Compile_Pr();
    }
    Get_CompiledPr(_copy: boolean) {
      return this.drawn;
    }
    Internal_Compile_Pr() {
      const formatting = new CTextPr(this.stored);
      formatting.CheckFontScale();
      return formatting;
    }
  }
  const FontCalculator = {
    Calculate: (
      text: { CheckSelectedRunContent(check: Check): boolean },
      result: { FontSize?: number | undefined; Lang: object },
    ) => {
      const sizes = new Set<number>();
      text.CheckSelectedRunContent((run) => {
        sizes.add(run.Get_CompiledPr(false).FontSize);
        return false;
      });
      result.FontSize = sizes.size === 1 ? [...sizes][0] : undefined;
    },
  };
  const classes = { ParaRun, CTextPr, FontCalculator } as unknown as TextClasses;
  const text = (...sizes: number[]) => {
    const runs = sizes.map((size) => new ParaRun(size));
    return { runs, CheckRunContent: (check: unknown) => runs.some((run) => (check as Check)(run)) };
  };
  const box = (...sizes: number[]) => {
    const content = text(...sizes);
    return { getDocContent: () => content };
  };
  const sizeOf = (selected: Partial<SelectedDrawings>) =>
    drawingFontSize(classes, { ...NOTHING_SELECTED, ...selected });
  return { classes, text, box, sizeOf };
};

const chart = (size: number) => ({
  applyLabelsFunction: () => {},
  getDocContent: () => null,
  getParagraphTextPr: () => ({ FontSize: size }),
});
const picture = { getDocContent: () => null };

describe("the font size of selected drawings", () => {
  it("is the one all text in them has", () => {
    const { box, text, sizeOf } = engine();
    expect(sizeOf({ selectedObjects: [box(14, 14), { graphicObject: text(14) }, picture] })).toBe(14);
  });

  it("is none where they have several", () => {
    const { box, text, sizeOf } = engine();
    expect(sizeOf({ selectedObjects: [box(14, 40)] })).toBeNull();
    expect(sizeOf({ selectedObjects: [{ graphicObject: text(14, 40) }] })).toBeNull();
    expect(sizeOf({ selectedObjects: [box(14), box(40)] })).toBeNull();
  });

  it("counts what is in a group, or only what is selected in it", () => {
    const { box, sizeOf } = engine();
    const group = {
      arrGraphicObjects: [box(14), { arrGraphicObjects: [box(40)] }],
      getDocContent: () => null,
    };
    expect(sizeOf({ selectedObjects: [group] })).toBeNull();
    const selection = { groupSelection: { selectedObjects: [box(40)] } };
    expect(sizeOf({ selectedObjects: [group], selection })).toBe(40);
  });

  it("counts a chart with the size the engine tells for it", () => {
    const { box, sizeOf } = engine();
    expect(sizeOf({ selectedObjects: [chart(10)] })).toBe(10);
    expect(sizeOf({ selectedObjects: [chart(10), box(10)] })).toBe(10);
    expect(sizeOf({ selectedObjects: [chart(10), box(14)] })).toBeNull();
  });

  it("is that of the text around a picture", () => {
    const { sizeOf } = engine();
    expect(sizeOf({ selectedObjects: [picture], getParagraphTextPr: () => ({ FontSize: 11 }) })).toBe(11);
    expect(sizeOf({ selectedObjects: [picture] })).toBeNull();
  });

  it("is the stored one where the text is shrunk to fit, and leaves what is drawn alone", () => {
    const { classes, box, sizeOf } = engine(0.5);
    const { Get_CompiledPr } = classes.ParaRun.prototype;
    const { CheckFontScale } = classes.CTextPr.prototype;
    const shrunk = box(20);
    expect(sizeOf({ selectedObjects: [shrunk] })).toBe(20);
    expect(shrunk.getDocContent().runs[0]?.drawn.FontSize).toBe(10);
    expect(classes.ParaRun.prototype.Get_CompiledPr).toBe(Get_CompiledPr);
    expect(classes.CTextPr.prototype.CheckFontScale).toBe(CheckFontScale);
  });
});

describe("the font size with the cursor in a drawing", () => {
  const edited = { IsTextSelectionUse: () => true, MoveCursorRight: () => false };

  it("is the one the engine works out for the text, without the shrinking", () => {
    const { text, sizeOf } = engine(0.5);
    const [run] = text(20).runs;
    const content = { ...edited, GetCalculatedTextPr: () => run?.Get_CompiledPr(false) };
    expect(sizeOf({ getTargetDocContent: () => content as never })).toBe(20);
  });

  it("is that of the cells selected in a table", () => {
    const { text, sizeOf } = engine();
    const cells = [text(14), text(14), text(40)];
    const withCells = (selected: number[]) => {
      const table = {
        ...edited,
        GetSelectionArray: () => selected.map((Cell) => ({ Row: 0, Cell })),
        GetRow: () => ({ GetCell: (index: number) => ({ GetContent: () => cells[index] }) }),
      };
      return (_updateHistory?: boolean, orTable?: boolean) => (orTable ? table : null) as never;
    };
    expect(sizeOf({ getTargetDocContent: withCells([0, 1]) })).toBe(14);
    expect(sizeOf({ getTargetDocContent: withCells([0, 2]) })).toBeNull();
  });
});
