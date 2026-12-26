import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, createFile, expectEditorReady, openDocument, storedDocx, upload } from "./app";
import { partXml } from "./docx";
import { openField } from "./pdf-page";
import { goTo } from "./sheet";

/** Dokumente öffnen, darin tippen und sie gleich verlassen, für mehrere Specs (#323). */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const openUploaded = (name: string) => async (page: Page) => {
  await upload(page, testFile(name), name);
  await openDocument(page, name, collectErrors(page));
};
const openText = (kind: "Notiz (Markdown)" | "Textdatei") => async (page: Page) => {
  await createFile(page, kind, "Einkauf");
  await expect(page.getByTestId("text-editor").locator(".cm-content")).toBeVisible();
};

export const typeWord = async (page: Page, text = "Neu") => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};

const typeTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // In den Titel, rechts von der Folienliste (presentation.spec.ts editTitle).
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("End");
  await page.keyboard.type("Neu");
};

export const typeNote = async (page: Page, text = "Neu") => {
  await page.getByTestId("text-editor").locator(".cm-content").click();
  await page.keyboard.type(text);
};

const partOf = (part: string) => async (page: Page, fileId: string) => {
  try {
    return partXml(await storedDocx(page, fileId), part);
  } catch {
    // Ohne Text hat eine Tabelle den Teil nicht.
    return "";
  }
};
export const storedNote = async (page: Page, fileId: string) =>
  new TextDecoder().decode(await storedDocx(page, fileId));

export type Editor = {
  name: string;
  open: (page: Page) => Promise<void>;
  /** Tippt „Neu“; was danach noch offen ist, etwa ein Feld, bleibt offen. */
  type: (page: Page) => Promise<void>;
  /** Der Text der neuesten Version. */
  stored: (page: Page, fileId: string) => Promise<string>;
};

export const WORD: Editor = {
  name: "Text",
  open: openUploaded("hello.docx"),
  type: typeWord,
  stored: partOf("word/document.xml"),
};
export const SHEET: Editor = {
  name: "Tabelle",
  open: async (page) => {
    await createFile(page, "Tabelle", "Haushalt");
    await expectEditorReady(page, collectErrors(page));
  },
  type: async (page) => {
    await goTo(page, "A1");
    await page.keyboard.type("Neu");
    await page.keyboard.press("Enter");
  },
  stored: partOf("xl/sharedStrings.xml"),
};
export const OPEN_CELL: Editor = {
  ...SHEET,
  name: "Tabelle mit offener Zelle",
  type: async (page) => {
    await goTo(page, "A1");
    await page.keyboard.type("Neu");
  },
};
export const SLIDES: Editor = {
  name: "Präsentation",
  open: openUploaded("vortrag.pptx"),
  type: typeTitle,
  stored: partOf("ppt/slides/slide1.xml"),
};
export const PDF_FIELD: Editor = {
  name: "PDF mit offenem Feld",
  open: openUploaded("formular.pdf"),
  type: async (page) => {
    await openField(page, { name: "name", at: [240, 716] });
    await page.keyboard.type("Neu", { delay: 40 });
  },
  stored: async (page, fileId) => {
    const pdf = await PDFDocument.load(await storedDocx(page, fileId));
    return pdf.getForm().getTextField("name").getText() ?? "";
  },
};
export const NOTE: Editor = {
  name: "Notiz (.md)",
  open: openText("Notiz (Markdown)"),
  type: typeNote,
  stored: storedNote,
};
export const PLAIN: Editor = { ...NOTE, name: "Textdatei (.txt)", open: openText("Textdatei") };

export const EDITORS = [WORD, SHEET, OPEN_CELL, SLIDES, PDF_FIELD, NOTE, PLAIN];

export const clickBack = (page: Page) => page.getByRole("button", { name: "Zurück", exact: true }).click();
export const closeFromMenu = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menu", { name: "Datei" }).getByRole("menuitem", { name: "Schließen" }).click();
};
export const browserBack = (page: Page) => page.evaluate(() => history.back());

export const status = (page: Page) => page.getByTestId("editor-status");
export const leaveDialog = (page: Page) => page.getByRole("dialog", { name: "Noch nicht gespeichert" });

/** Zählt, wie oft diese Seite von jetzt an eine Version hochlädt. */
export const countUploads = (page: Page) => {
  const uploads: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/content")) uploads.push(request.url());
  });
  return uploads;
};
