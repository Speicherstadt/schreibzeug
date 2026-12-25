import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { pagePoint } from "./pdf-page";

/**
 * Auf welcher Seite eine Notiz liegt. Die Kommentarspalte verkleinert die Seiten, bevor die Notiz entsteht; an
 * derselben Stelle des Bildschirms liegt danach eine andere Seite (#481).
 */

type PdfWindow = {
  editor: { getDocumentRenderer(): { currentPage: number; navigateToPage(page: number): void } };
};

const ADDRESS = "https://example.org/";

/** Öffnet ein PDF mit 20 leeren Seiten, auf der zehnten ein Link, und liest Seite 10. */
const readPageTen = async (page: Page, testInfo: TestInfo) => {
  const blank = await PDFDocument.create();
  for (const _ of Array(20)) blank.addPage([595, 842]);
  const action = { S: "URI", URI: PDFString.of(ADDRESS) };
  const link = { Type: "Annot", Subtype: "Link", Rect: [72, 600, 300, 640], A: action };
  blank.getPage(9).node.set(PDFName.of("Annots"), blank.context.obj([link]));
  const path = testInfo.outputPath("zwanzig.pdf");
  await writeFile(path, await blank.save());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "zwanzig.pdf");
  await openDocument(page, "zwanzig.pdf", collectErrors(page));
  const body = page.getByTestId("engine-frame").contentFrame().locator("body");
  await body.evaluate(() => (window as unknown as PdfWindow).editor.getDocumentRenderer().navigateToPage(9));
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 10 von 20");
};

const beginNote = async (page: Page) => {
  const tools = page.getByRole("button", { name: "Werkzeuge" });
  if (await tools.isVisible()) await tools.click();
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
};

const writeNote = async (page: Page) => {
  await page.getByLabel("Notiz zur Seite").fill("Hallo");
  await page
    .getByRole("complementary", { name: "Kommentare" })
    .getByRole("button", { name: "Kommentieren", exact: true })
    .click();
};

/** Die Seiten der gespeicherten Datei, auf denen eine Notiz liegt. */
const notedPages = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf
    .getPages()
    .flatMap((sheet, index) =>
      (sheet.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
        .filter(
          (ref) => pdf.context.lookup(ref, PDFDict).lookup(PDFName.of("Subtype")) === PDFName.of("Text"),
        )
        .map(() => index + 1),
    );
};

const expectNoteOn = async (page: Page, number: number) => {
  await expect.poll(() => notedPages(page), { timeout: 30_000 }).not.toEqual([]);
  expect(await notedPages(page)).toEqual([number]);
};

const phone = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true };

for (const { where, use } of [
  { where: "on a phone", use: phone },
  { where: "in a window of 400 px", use: { viewport: { width: 400, height: 800 } } },
  { where: "in a window of 1280 px", use: { viewport: { width: 1280, height: 800 } } },
])
  test.describe(where, () => {
    test.use(use);

    for (const isTouched of [false, true])
      test(`a note lands on the page being read, ${isTouched ? "after" : "without"} a click into it`, async ({
        page,
      }, testInfo) => {
        await readPageTen(page, testInfo);
        if (isTouched) await page.getByTestId("engine-frame").click();
        await expect(page.getByTestId("pdf-position")).toHaveText("Seite 10 von 20");
        await beginNote(page);
        await writeNote(page);
        await expectNoteOn(page, 10);
      });
  });

test("a note from the context menu lands on the page that was clicked", async ({ page }, testInfo) => {
  await readPageTen(page, testInfo);
  const frame = page.getByTestId("engine-frame");
  await frame.hover();
  // Der untere Rand von Seite 9 ragt über der gelesenen ins Bild.
  await page.mouse.wheel(0, -120);
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 10 von 20");
  await frame.click({ button: "right", position: { x: 640, y: 30 } });
  await page.getByRole("menuitem", { name: "Notiz hinzufügen" }).click();
  await writeNote(page);
  await expectNoteOn(page, 9);
});

test("a note after a click on a link lands on the page, not on the link", async ({ page }, testInfo) => {
  await page.context().route(`${ADDRESS}**`, (route) => route.fulfill({ body: "Ziel" }));
  await readPageTen(page, testInfo);
  const { x, y } = await pagePoint(page, 120, 620);
  const opened = page.context().waitForEvent("page");
  await page.mouse.click(x, y);
  await (await opened).close();
  await beginNote(page);
  await writeNote(page);
  await expectNoteOn(page, 10);
});
