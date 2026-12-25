import { initialPdfState, type PdfCommands } from "@schreibzeug/editor-core";
import { describe, expect, it } from "vitest";
import { type PdfMenuContext, pagesLabel, pdfMenus, toggleTool } from "./pdf-menus";

describe("pagesLabel", () => {
  it("counts pages from 1 and joins runs", () => {
    expect(pagesLabel([1])).toBe("Seite 2");
    expect(pagesLabel([0, 1, 2])).toBe("Seiten 1–3");
    expect(pagesLabel([3, 0, 2])).toBe("Seiten 1, 3–4");
  });
});

describe("toggleTool", () => {
  it("switches a tool on, and off again to selecting", () => {
    const picked: string[] = [];
    const commands = { setTool: (tool: string) => picked.push(tool) } as unknown as PdfCommands;
    toggleTool(commands, "select", "highlight");
    toggleTool(commands, "highlight", "highlight");
    expect(picked).toEqual(["highlight", "select"]);
  });
});

describe("pdfMenus", () => {
  const context = () => ({
    state: { ...initialPdfState, status: "ready" as const },
    commands: {} as PdfCommands,
    pages: null,
    view: null,
    onClipboardRefused: () => {},
    onFind: () => {},
    onAddNote: () => {},
    onAddTextBox: () => {},
    onSign: null,
    onSignDigitally: null,
    onRequestSignatures: null,
    onAppendPdf: () => {},
    onExtractPages: null,
    onRecognizeText: null,
    notify: () => {},
  });

  it("offers pages to append and to save apart, the latter only where a file can be made", () => {
    const pages = pdfMenus(context()).find((menu) => menu.label === "Seiten");
    const items = pages?.groups.flat() ?? [];
    expect(items.find((item) => item.label === "PDF anhängen …")?.disabled).toBe(false);
    expect(items.find((item) => item.label === "Als neues PDF speichern")?.disabled).toBe(true);
    expect(items.find((item) => item.label === "Text erkennen (OCR) …")?.disabled).toBe(true);
    const recognize = () => {};
    const withOcr = pdfMenus({ ...context(), onRecognizeText: recognize }).find(
      (menu) => menu.label === "Seiten",
    );
    const item = withOcr?.groups.flat().find((entry) => entry.label === "Text erkennen (OCR) …");
    expect(item?.disabled).toBe(false);
    const comment = pdfMenus(context()).find((menu) => menu.label === "Kommentieren");
    expect(comment?.groups.flat().find((item) => item.label === "Unterschreiben …")?.disabled).toBe(true);
  });

  it("offers finding under Bearbeiten, without replacing", () => {
    const opened: string[] = [];
    const items =
      pdfMenus({ ...context(), onFind: () => opened.push("find") })
        .find((menu) => menu.label === "Bearbeiten")
        ?.groups.flat() ?? [];
    items.find((item) => item.label === "Suchen")?.onSelect?.();
    expect(opened).toEqual(["find"]);
    expect(items.map((item) => item.label)).not.toContain("Suchen und ersetzen");
  });

  it("offers finding only once the PDF is open", () => {
    const find = (changes: Partial<PdfMenuContext>) =>
      pdfMenus({ ...context(), ...changes })
        .flatMap((menu) => menu.groups.flat())
        .find((item) => item.label === "Suchen");
    expect(find({})?.disabled).toBe(false);
    expect(find({ commands: null })?.disabled).toBe(true);
    expect(find({ state: { ...initialPdfState, status: "loading" } })?.disabled).toBe(true);
  });

  it("offers to request signatures only where the owner may (onRequestSignatures)", () => {
    const labels = (onRequestSignatures: (() => void) | null) =>
      pdfMenus({ ...context(), onRequestSignatures })
        .find((menu) => menu.label === "Kommentieren")
        ?.groups.flat()
        .map((item) => item.label);
    expect(labels(null)).not.toContain("Unterschriften anfordern …");
    expect(labels(() => {})).toContain("Unterschriften anfordern …");
  });
});
