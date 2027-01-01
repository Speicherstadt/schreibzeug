import { describe, expect, it } from "vitest";
import { createEngineColor } from "../src/colors";
import { clampFontSize, createTextCommands } from "../src/commands";
import type { EngineColor } from "../src/engine-types";
import { LIST_PRESETS } from "../src/lists";
import { type EditorEvent, initialEditorState, reduceEditorState } from "../src/state";
import { createFakeEngine, FakeColor } from "./fake-engine";

const setup = (state = initialEditorState) => {
  const engine = createFakeEngine();
  const api = new engine.window.Asc.asc_docs_api({});
  const commands = createTextCommands(
    api,
    () => state,
    engine.window.AscCommon,
    createEngineColor(FakeColor),
  );
  return { commands, calls: engine.api().calls };
};

const lastCall = (calls: Array<[string, ...unknown[]]>) => calls.at(-1);

describe("createTextCommands", () => {
  it("raises the selection, and puts raised text back on the line", () => {
    const raised = {
      ...initialEditorState,
      text: { ...initialEditorState.text, baseline: "superscript" as const },
    };
    const first = setup();
    first.commands.toggleBaseline("superscript");
    expect(lastCall(first.calls)).toEqual(["put_TextPrBaseline", 2]);
    const second = setup(raised);
    second.commands.toggleBaseline("superscript");
    expect(lastCall(second.calls)).toEqual(["put_TextPrBaseline", 0]);
    second.commands.toggleBaseline("subscript");
    expect(lastCall(second.calls)).toEqual(["put_TextPrBaseline", 1]);
  });

  it("clears formatting and breaks the page", () => {
    const { commands, calls } = setup();
    commands.clearFormatting();
    expect(lastCall(calls)).toEqual(["ClearFormating"]);
    commands.insertPageBreak();
    expect(lastCall(calls)).toEqual(["put_AddPageBreak"]);
  });

  it("turns bold on when the selection is not bold", () => {
    const { commands, calls } = setup();
    commands.toggleBold();
    expect(lastCall(calls)).toEqual(["put_TextPrBold", true]);
  });

  it("turns bold off when the selection is bold", () => {
    const { commands, calls } = setup(reduceEditorState(initialEditorState, { type: "bold", value: true }));
    commands.toggleBold();
    expect(lastCall(calls)).toEqual(["put_TextPrBold", false]);
  });

  it("toggles italic and underline from the current state", () => {
    const { commands, calls } = setup();
    commands.toggleItalic();
    expect(lastCall(calls)).toEqual(["put_TextPrItalic", true]);
    commands.toggleUnderline();
    expect(lastCall(calls)).toEqual(["put_TextPrUnderline", true]);
  });

  it("sends alignment as the engine's constant", () => {
    const { commands, calls } = setup();
    commands.setAlign("center");
    expect(lastCall(calls)).toEqual(["put_PrAlign", 2]);
  });

  it("selects the whole document", () => {
    const { commands, calls } = setup();
    commands.selectAll();
    expect(lastCall(calls)).toEqual(["asc_EditSelectAll"]);
  });

  it("passes undo and redo through", () => {
    const { commands, calls } = setup();
    commands.undo();
    commands.redo();
    expect(calls.slice(-2)).toEqual([["Undo"], ["Redo"]]);
  });

  it.each([
    [11, "larger", 12],
    [11, "smaller", 10],
    [300, "larger", 300],
    [1, "smaller", 1],
  ] as const)("changes one font size by 1 pt, up to what the engine accepts: %d %s", (size, to, expected) => {
    const { commands, calls } = setup(
      reduceEditorState(initialEditorState, { type: "fontSize", value: size }),
    );
    commands.changeFontSize(to);
    expect(lastCall(calls)).toEqual(["put_TextPrFontSize", expected]);
  });

  it("leaves the step to the engine when several font sizes are selected", () => {
    const { commands, calls } = setup(
      reduceEditorState(initialEditorState, { type: "fontSize", value: null }),
    );
    commands.changeFontSize("larger");
    expect(lastCall(calls)).toEqual(["FontSizeIn"]);
    commands.changeFontSize("smaller");
    expect(lastCall(calls)).toEqual(["FontSizeOut"]);
  });
});

describe("clampFontSize", () => {
  it.each([
    [0, 1],
    [11, 11],
    [10.3, 10.5],
    [12.74, 12.5],
    [301, 300],
  ])("clamps %d to %d", (input, expected) => {
    expect(clampFontSize(input)).toBe(expected);
  });

  const after = (...events: EditorEvent[]) => events.reduce(reduceEditorState, initialEditorState);

  it("toggles strikethrough from the current state", () => {
    const { commands, calls } = setup(after({ type: "strikeout", value: true }));
    commands.toggleStrikeout();
    expect(lastCall(calls)).toEqual(["put_TextPrStrikeout", false]);
  });

  it("sets the font and the paragraph style by name", () => {
    const { commands, calls } = setup();
    commands.setFontName("Carlito");
    expect(lastCall(calls)).toEqual(["put_TextPrFontName", "Carlito"]);
    commands.setStyle("Heading 1");
    expect(lastCall(calls)).toEqual(["put_Style", "Heading 1"]);
  });

  it("sends a colour as sRGB, and automatic as Auto", () => {
    const { commands, calls } = setup();
    const sentColor = () => lastCall(calls)?.[1] as EngineColor;
    commands.setColor("#c0392b");
    const red = sentColor();
    expect([red.asc_getR(), red.asc_getG(), red.asc_getB(), red.asc_getAuto()]).toEqual([192, 57, 43, false]);
    commands.setColor(null);
    expect(sentColor().asc_getAuto()).toBe(true);
  });

  it("starts a list, and ends it when the paragraph is in one of that kind", async () => {
    const { commands, calls } = setup();
    await commands.toggleList("bullet");
    expect(lastCall(calls)).toEqual(["put_ListTypeCustom", LIST_PRESETS.bullet]);

    const inList = setup(after({ type: "list", value: "bullet" }));
    await inList.commands.toggleList("bullet");
    expect(lastCall(inList.calls)).toEqual(["put_ListTypeCustom", LIST_PRESETS.remove]);
    await inList.commands.toggleList("number");
    expect(lastCall(inList.calls)).toEqual(["put_ListTypeCustom", LIST_PRESETS.number]);
  });

  it("inserts a table within Word's limits", () => {
    const { commands, calls } = setup();
    commands.insertTable(3, 2);
    expect(lastCall(calls)).toEqual(["put_Table", 3, 2]);
    commands.insertTable(100, 0);
    expect(lastCall(calls)).toEqual(["put_Table", 63, 1]);
  });

  it("adds and removes rows and columns where asked", () => {
    const { commands, calls } = setup();
    commands.addRow("above");
    commands.addRow("below");
    commands.addColumn("left");
    commands.addColumn("right");
    commands.deleteRow();
    commands.deleteColumn();
    commands.deleteTable();
    expect(calls.slice(-7).map(([name]) => name)).toEqual([
      "addRowAbove",
      "addRowBelow",
      "addColumnLeft",
      "addColumnRight",
      "remRow",
      "remColumn",
      "remTable",
    ]);
  });
});
