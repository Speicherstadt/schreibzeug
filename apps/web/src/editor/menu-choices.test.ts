import {
  initialEditorState,
  initialPdfState,
  initialSheetState,
  initialSlideState,
} from "@schreibzeug/editor-core";
import { describe, expect, it } from "vitest";
import type { Menu } from "../ui/menu-bar";
import { type PdfMenuContext, pdfMenus } from "./pdf-menus";
import { type SheetMenuContext, sheetMenus } from "./sheet-menus";
import { type SlideMenuContext, slideMenus } from "./slide-menus";
import { type TextMenuContext, textMenus } from "./text-menus";
import { type WordMenuContext, wordMenus } from "./word-menus";

/** Je Gruppe mit Einzelwahl: Menü, Name der Gruppe und was gerade gilt. */
const choicesOf = (menus: Menu[]) =>
  menus.flatMap(({ label, groups }) =>
    groups
      .filter((group) => group[0]?.choice !== undefined)
      .map((group) => [
        label,
        group[0]?.choice,
        group.filter((item) => item.checked).map((item) => item.label),
      ]),
  );

const word = {
  state: {
    ...initialEditorState,
    text: { ...initialEditorState.text, align: "center" },
    paragraph: { ...initialEditorState.paragraph, list: "number", lineSpacing: 1.5 },
    document: { ...initialEditorState.document, zoom: 100 },
    // A5 quer mit schmalen Rändern (1,27 cm).
    page: {
      width: 210,
      height: 148,
      portrait: false,
      margins: { top: 12.7, left: 12.7, bottom: 12.7, right: 12.7 },
    },
    review: { ...initialEditorState.review, display: "final" },
  },
  mobileView: { on: false, toggle: () => {} },
  mailMerge: {},
} as unknown as WordMenuContext;

const slides = {
  state: {
    ...initialSlideState,
    text: { ...initialSlideState.text, align: "right" },
    list: "bullet",
    transition: "fade",
    document: { ...initialSlideState.document, zoom: 75 },
  },
} as unknown as SlideMenuContext;

const sheet = {
  state: {
    ...initialSheetState,
    cell: { ...initialSheetState.cell, align: "left", numberFormat: "percent" },
    document: { ...initialSheetState.document, zoom: 150 },
  },
} as unknown as SheetMenuContext;

const pdf = {
  state: {
    ...initialPdfState,
    tool: "highlight",
    document: { ...initialPdfState.document, zoom: 200 },
  },
} as unknown as PdfMenuContext;

const markdown = {
  state: { marks: ["bold"], block: "h2", canUndo: false, canRedo: false },
  markdown: true,
  readOnly: false,
  mode: "split",
} as unknown as TextMenuContext;

describe("the choices in the editors' menus (#190)", () => {
  it("names each choice of a text document and marks the one that holds", () => {
    expect(choicesOf(wordMenus(word))).toEqual([
      ["Ansicht", "Zoom", ["100 %"]],
      ["Layout", "Seitenausrichtung", ["Querformat"]],
      ["Layout", "Papierformat", ["A5"]],
      ["Layout", "Seitenränder", ["Ränder schmal"]],
      ["Format", "Ausrichtung", ["Zentriert"]],
      ["Format", "Liste", ["Nummerierung"]],
      ["Format", "Zeilenabstand", ["Zeilenabstand 1,5"]],
      ["Überprüfen", "Anzeige der Änderungen", ["Anzeige: Endgültig"]],
    ]);
  });

  it("does so in a presentation", () => {
    expect(choicesOf(slideMenus(slides))).toEqual([
      ["Ansicht", "Zoom", ["75 %"]],
      ["Übergänge", "Übergänge", ["Verblassen"]],
      ["Format", "Ausrichtung", ["Rechtsbündig"]],
      ["Format", "Liste", ["Aufzählung"]],
    ]);
  });

  it("does so in a spreadsheet, for the chart only where one is selected", () => {
    const choices = [
      ["Ansicht", "Zoom", ["150 %"]],
      ["Format", "Ausrichtung", ["Linksbündig"]],
      ["Format", "Zahlenformat", ["Zahlenformat: Prozent"]],
    ];
    expect(choicesOf(sheetMenus(sheet))).toEqual(choices);
    const data = { ...sheet.state.data, chart: "line" as const };
    expect(choicesOf(sheetMenus({ ...sheet, state: { ...sheet.state, data } }))).toEqual([
      choices[0],
      ["Einfügen", "Diagrammtyp", ["Diagramm: Linien"]],
      ...choices.slice(1),
    ]);
  });

  it("does so in a PDF and a note", () => {
    expect(choicesOf(pdfMenus(pdf))).toEqual([
      ["Ansicht", "Werkzeug", []],
      ["Ansicht", "Zoom", ["200 %"]],
      ["Kommentieren", "Werkzeug", ["Text hervorheben"]],
    ]);
    expect(choicesOf(textMenus(markdown))).toEqual([
      ["Ansicht", "Ansicht", ["Quelltext und Vorschau"]],
      ["Format", "Absatzart", ["Überschrift 2"]],
    ]);
  });
});
