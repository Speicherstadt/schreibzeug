import { writeFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Ein PDF mit einer Markierung, deren Text (/Contents) leer ist (ISO 32000-1, 12.5.2). */
const withEmptyHighlight = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const highlight = pdf.context.register(
    pdf.context.obj({
      Type: "Annot",
      Subtype: "Highlight",
      Rect: [100, 600, 300, 640],
      QuadPoints: [100, 640, 300, 640, 100, 600, 300, 600],
      C: [1, 1, 0],
      F: 4,
      Contents: PDFString.of(""),
    }),
  );
  page.node.set(PDFName.of("Annots"), pdf.context.obj([highlight]));
  return pdf.save({ useObjectStreams: false });
};

test("a comment on a highlight with an empty text is taken at the first try", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("markiert.pdf");
  await writeFile(path, await withEmptyHighlight());
  await upload(page, path, "markiert.pdf");
  await openDocument(page, "markiert.pdf", errors);
  const point = await pagePoint(page, 200, 620);
  await page.mouse.click(point.x, point.y);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");

  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Notiz zur Seite")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
});

/** Der Text der Markierung in der gespeicherten Datei. */
const storedHighlight = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Highlight"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString).decodeText())
    .join();
};

const commentOnHighlight = async (page: Page) => {
  const point = await pagePoint(page, 200, 620);
  await page.mouse.click(point.x, point.y);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
};

test("a comment on a highlight with an empty text is back after undo and redo", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("markiert.pdf");
  await writeFile(path, await withEmptyHighlight());
  await upload(page, path, "markiert.pdf");
  await openDocument(page, "markiert.pdf", errors);
  await commentOnHighlight(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expect(page.getByRole("article")).not.toContainText("Bitte prüfen");
  await page.getByRole("button", { name: "Wiederholen", exact: true }).first().click();
  await expect(page.getByRole("article")).toContainText("Anna Berger");
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
});

test("a comment on a highlight with an empty text reaches the others and survives their reply", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("markiert.pdf");
  await writeFile(path, await withEmptyHighlight());
  await upload(page, path, "markiert.pdf");
  await openDocument(page, "markiert.pdf", errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await ben.page.getByRole("button", { name: "Kommentare", exact: true }).click();
  const seenByBen = ben.page.getByRole("article");
  await page.bringToFront();
  await commentOnHighlight(page);
  await expect(seenByBen).toContainText("Anna Berger");
  await expect.soft(seenByBen).toContainText("Bitte prüfen");

  // Eine Antwort schickt den ganzen Kommentar zurück, mit dem Text, den Ben sieht.
  await seenByBen.getByRole("textbox").fill("Mache ich");
  await seenByBen.getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("Mache ich");
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");

  await save(page);
  expect(await storedHighlight(page, openFileId(page))).toBe("Bitte prüfen");
});
