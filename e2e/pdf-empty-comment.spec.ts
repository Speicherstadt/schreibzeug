import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { pagePoint } from "./pdf-page";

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
