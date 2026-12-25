import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFStream, PDFString } from "pdf-lib";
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
import { test } from "./test";

/**
 * Scheitert die Engine an einer Angabe einer Anmerkung, fehlt nur diese Angabe; die Kommentare stehen alle in
 * der Liste (#554).
 */

/** Ein PDF mit einer Seite, darauf eine Notiz, diese Anmerkung und noch eine Notiz. */
const pdfWith = async (annotation: Record<string, unknown>) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const all = [
    { Subtype: "Text", Rect: [400, 760, 420, 780], Contents: PDFString.of("Davor") },
    { Rect: [72, 700, 240, 760], Contents: PDFString.of("Dazwischen"), ...annotation },
    { Subtype: "Text", Rect: [400, 600, 420, 620], Contents: PDFString.of("Danach") },
  ];
  const refs = all.map((fields) =>
    pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields } as never)),
  );
  page.node.set(PDFName.of("Annots"), pdf.context.obj(refs));
  return pdf.save();
};

/** Die zweite Anmerkung, wie sie in der Datei steht. */
const annotationIn = async (file: Uint8Array) => {
  const pdf = await PDFDocument.load(file);
  return pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).lookup(1, PDFDict);
};

/** Was in der zweiten Anmerkung unter diesem Schlüssel steht; Text ohne seine Kodierung. */
const detailIn = async (file: Uint8Array, keys: string[]) => {
  const found = keys.reduce<unknown>(
    (dict, key) => (dict as PDFDict).lookup(PDFName.of(key)),
    await annotationIn(file),
  );
  return found instanceof PDFString || found instanceof PDFHexString ? found.decodeText() : String(found);
};

const cards = (page: Page) => page.getByRole("complementary").getByRole("article");

/** Öffnet das PDF und die Kommentare; `engineErrors` sind die Fehler der Engine bis dahin und danach. */
const openForeign = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, pdf);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Eine neue Notiz, damit es etwas zu speichern gibt. */
const addNote = async (page: Page) => {
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Neu");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
};

/** Ein Stempel ohne Aussehen, den die Engine beim Lesen nachzeichnen will. */
const stampNamed = (name: string) => ({
  Subtype: "Stamp",
  Name: name,
  OMetadata: PDFString.of('{"isOO":true}'),
});

for (const { name, annotation, detail } of [
  {
    name: "a polygon with line endings",
    annotation: {
      Subtype: "Polygon",
      Vertices: [80, 710, 200, 710, 150, 750],
      LE: ["OpenArrow", "Circle"],
    },
    detail: ["LE"],
  },
  {
    name: "a link to a page it does not have",
    annotation: { Subtype: "Link", A: { S: "GoTo", D: [99, "Fit"] } },
    detail: ["A", "D"],
  },
  {
    name: "a stamp the engine does not know",
    annotation: stampNamed("Unbekannt"),
    detail: ["OMetadata"],
  },
])
  test(`lists all comments of a PDF with ${name}, and keeps ${detail.join("/")} in the file`, async ({
    page,
  }, testInfo) => {
    const original = await pdfWith(annotation);
    const engineErrors = await openForeign(page, testInfo, original);
    await expect(cards(page).locator("p")).toHaveText(["Davor", "Dazwischen", "Danach"]);

    await addNote(page);
    await save(page);
    const saved = await storedDocx(page, openFileId(page));
    expect(await detailIn(saved, detail)).toBe(await detailIn(original, detail));
    expect(engineErrors()).toEqual([]);
  });

test("an answer reaches the others although the engine could not load its stamps", async ({
  page,
  browser,
}, testInfo) => {
  // Nur bei einer Person: Dann müssen die Anmerkungen trotzdem bei beiden dieselben Kennungen haben.
  await page.route("**/annotations/stamps/**", (route) => route.abort());
  const engineErrors = await openForeign(page, testInfo, await pdfWith(stampNamed("SB_Draft")));
  const ben = await openAs(browser, page.url(), testInfo);
  await ben.page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await page.bringToFront();
  const after = (who: Page) => cards(who).filter({ hasText: "Danach" });
  await after(page).getByRole("textbox").fill("Antwort von Anna");
  await after(page).getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(after(ben.page)).toContainText("Antwort von Anna");
  expect(engineErrors()).toEqual([]);
});

/**
 * So schreibt die Engine einen Stempel beim Kopieren: ohne Aussehen, der Platz steht in OMetadata
 * (pdf/src/annotations/base.js WriteToBinaryBase).
 */
const COPIED_STAMP = {
  ...stampNamed("SB_Draft"),
  OMetadata: PDFString.of(JSON.stringify({ isOO: true, InRect: [72, 142, 72, 82, 240, 82, 240, 142] })),
};

test("a stamp the engine could not draw is not saved as an empty one", async ({ page }, testInfo) => {
  // Mit einem leeren Aussehen zeichnete ihn niemand mehr, auch wenn die Liste wieder lädt.
  await page.route("**/annotations/stamps/**", (route) => route.abort());
  const engineErrors = await openForeign(page, testInfo, await pdfWith(COPIED_STAMP));
  await addNote(page);
  await save(page);
  const stamp = await annotationIn(await storedDocx(page, openFileId(page)));
  expect(stamp.has(PDFName.of("AP"))).toBe(false);
  expect(String(stamp.lookup(PDFName.of("Rect")))).toBe("[ 72 700 240 760 ]");
  expect(engineErrors()).toEqual([]);
});

test("a stamp the engine can draw is saved with its drawing", async ({ page }, testInfo) => {
  const engineErrors = await openForeign(page, testInfo, await pdfWith(COPIED_STAMP));
  await addNote(page);
  await save(page);
  const stamp = await annotationIn(await storedDocx(page, openFileId(page)));
  const drawing = stamp.lookupMaybe(PDFName.of("AP"), PDFDict)?.lookup(PDFName.of("N"));
  expect(drawing instanceof PDFStream && drawing.getContentsSize()).toBeGreaterThan(0);
  expect(engineErrors()).toEqual([]);
});

test("saves although the engine cannot read the annotations of the file again", async ({
  page,
}, testInfo) => {
  await openForeign(page, testInfo, await pdfWith({ Subtype: "Square" }));
  await expect(cards(page)).toHaveCount(3);
  // An manchen Links auf eine fehlende Seite scheitert sie erst beim Speichern, aber nicht in jedem Lauf.
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  await frame?.evaluate(() => {
    type Viewer = { file: { nativeFile: { getAnnotationsInfo(): unknown } } };
    const { Asc } = window as unknown as { Asc: { editor: { getDocumentRenderer(): Viewer } } };
    Asc.editor.getDocumentRenderer().file.nativeFile.getAnnotationsInfo = () => {
      throw new Error("Absicht");
    };
  });
  await cards(page)
    .filter({ hasText: "Davor" })
    .getByRole("button", { name: "Kommentar löschen", exact: true })
    .click();
  await addNote(page);
  await save(page);
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const annotations = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray);
  const texts = annotations.asArray().map((ref) => {
    const text = pdf.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents"));
    return text instanceof PDFString || text instanceof PDFHexString ? text.decodeText() : undefined;
  });
  expect(texts.filter(Boolean)).toEqual(["Dazwischen", "Danach", "Neu"]);
});
