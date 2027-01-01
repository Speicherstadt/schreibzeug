import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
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
import { canUndo, slowLine, texts } from "./comments-together";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Eine Markierung und eine Notiz, deren Text (/Contents) leer ist (ISO 32000-1, 12.5.2). */
const EMPTY = {
  Highlight: { Rect: [100, 600, 300, 640], QuadPoints: [100, 640, 300, 640, 100, 600, 300, 600] },
  Text: { Rect: [190, 610, 210, 630], Name: "Comment" },
};
type Kind = keyof typeof EMPTY;

const withEmpty = async (kind: Kind): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const annotation = pdf.context.register(
    pdf.context.obj({
      Type: "Annot",
      Subtype: kind,
      ...EMPTY[kind],
      C: [1, 1, 0],
      F: 4,
      Contents: PDFString.of(""),
    }),
  );
  page.node.set(PDFName.of("Annots"), pdf.context.obj([annotation]));
  return pdf.save({ useObjectStreams: false });
};

const openEmpty = async (page: Page, testInfo: TestInfo, kind: Kind) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("leer.pdf");
  await writeFile(path, await withEmpty(kind));
  await upload(page, path, "leer.pdf");
  await openDocument(page, "leer.pdf", errors);
};

const comment = async (page: Page, text = "Bitte prüfen") => {
  const point = await pagePoint(page, 200, 620);
  await page.mouse.click(point.x, point.y);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.keyboard.press("Control+Enter");
};

/** Der Text der Anmerkung in der gespeicherten Datei, ohne die Antworten (/IRT). */
const storedText = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .filter((dict) => !dict.has(PDFName.of("IRT")))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

test("a comment on a highlight with an empty text is taken at the first try", async ({ page }, testInfo) => {
  await openEmpty(page, testInfo, "Highlight");
  await comment(page);

  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Notiz zur Seite")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
});

for (const kind of Object.keys(EMPTY) as Kind[]) {
  test(`a comment on a ${kind} annotation with an empty text is back after undo and redo`, async ({
    page,
  }, testInfo) => {
    await openEmpty(page, testInfo, kind);
    await comment(page);
    const text = page.getByRole("article").getByText("Bitte prüfen");
    await expect(text).toHaveCount(1);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    await expect(text).toHaveCount(0);
    await page.getByRole("button", { name: "Wiederholen", exact: true }).first().click();
    await expect(text).toHaveCount(1);
  });

  test(`a comment on a ${kind} annotation with an empty text reaches the others and survives their reply`, async ({
    page,
    browser,
  }, testInfo) => {
    await openEmpty(page, testInfo, kind);
    const ben = await openAs(browser, page.url(), testInfo);
    await ben.page.getByRole("button", { name: /^Kommentare/ }).click();
    const seenByBen = ben.page.getByRole("article");
    await page.bringToFront();
    await comment(page);
    await expect(seenByBen).toContainText("Anna Berger");
    await expect.soft(seenByBen).toContainText("Bitte prüfen");

    // Eine Antwort schickt den ganzen Kommentar zurück, mit dem Text, den Ben sieht.
    await seenByBen.getByRole("textbox").fill("Mache ich");
    await seenByBen.getByRole("button", { name: "Antworten", exact: true }).click();
    await expect(page.getByRole("article")).toContainText("Mache ich");
    await expect.soft(page.getByRole("article")).toContainText("Bitte prüfen");
    await save(page);
    expect(await storedText(page)).toEqual(["Bitte prüfen"]);
  });
}

test("first comments on a note with an empty text at the same moment both stay", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna);
  await openEmpty(anna, testInfo, "Text");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await ben.getByRole("button", { name: /^Kommentare/ }).click();
  await anna.bringToFront();
  await canUndo(anna);
  line.hold();
  await comment(anna, "Von Anna");
  await expect(texts(anna)).toHaveText(["Von Anna"]);
  await ben.bringToFront();
  await comment(ben, "Von Ben");
  await expect(texts(ben)).toHaveText(["Von Ben"]);
  await line.othersFirst();
  line.release();
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
});
