import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { pagePoint } from "./pdf-page";

/**
 * Vielecke und Linienzüge ohne Punkte aus anderen Programmen (#512). `Vertices` ist Pflicht (ISO 32000-1,
 * Tabelle 178); fehlt es, öffnete das ganze PDF nicht.
 */

type Fields = Record<string, unknown>;

const note = (text: string, y: number): Fields => ({
  Subtype: "Text",
  Rect: [400, y, 420, y + 20],
  Contents: PDFString.of(text),
});

/** Ein PDF mit einer Seite, darauf eine Notiz, die Form und noch eine Notiz. */
const pdfWithShape = async (shape: Fields) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const form = { Rect: [72, 700, 240, 760], Contents: PDFString.of("Form"), ...shape };
  const refs = [note("Davor", 760), form, note("Danach", 600)].map((fields) =>
    pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields } as never)),
  );
  page.node.set(PDFName.of("Annots"), pdf.context.obj(refs));
  return pdf.save();
};

const comments = (page: Page) => page.getByRole("complementary");
const listed = (page: Page) => comments(page).getByRole("article").locator("p");

const openPdf = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, pdf);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Die Texte der Anmerkungen jeder Seite der gespeicherten Datei. */
const stored = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf.getPages().map(({ node }) =>
    (node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
      .map((ref) => pdf.context.lookup(ref, PDFDict))
      .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
      .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText()),
  );
};

/** Ein wolkiger Rand (ISO 32000-1, Tabelle 167). */
const CLOUD = { BE: { S: "C", I: 1 } };

for (const { name, shape } of [
  { name: "a polygon without points", shape: { Subtype: "Polygon" } },
  { name: "a polyline with an empty list of points", shape: { Subtype: "PolyLine", Vertices: [] } },
  { name: "a polygon with half a point", shape: { Subtype: "Polygon", Vertices: [80] } },
  { name: "a cloudy polygon without points", shape: { Subtype: "Polygon", ...CLOUD } },
  {
    name: "a cloudy polygon with its first point twice",
    shape: { Subtype: "Polygon", ...CLOUD, Vertices: [80, 710, 80, 710, 200, 710, 150, 750] },
  },
  {
    name: "a cloudy polygon without a strength",
    shape: { Subtype: "Polygon", BE: { S: "C" }, Vertices: [80, 710, 200, 710, 150, 750] },
  },
  { name: "a cloudy rectangle without a strength", shape: { Subtype: "Square", BE: { S: "C" } } },
  {
    name: "a cloudy rectangle with hardly any strength",
    shape: { Subtype: "Square", BE: { S: "C", I: 1e-9 } },
  },
  { name: "a cloudy circle without a strength", shape: { Subtype: "Circle", BE: { S: "C" } } },
])
  test(`opens a PDF with ${name}, lists all comments and keeps them in the file`, async ({
    page,
  }, testInfo) => {
    const engineErrors = await openPdf(page, testInfo, await pdfWithShape(shape));
    await expect(listed(page)).toHaveText(["Davor", "Form", "Danach"]);

    await page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Notiz", exact: true })
      .click();
    await page.getByLabel("Notiz zur Seite").fill("Neu");
    await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
    await save(page);
    expect(await stored(page)).toEqual([["Davor", "Form", "Danach", "Neu"]]);
    expect(engineErrors()).toEqual([]);
  });

for (const { name, shape } of [
  { name: "a polygon", shape: { Subtype: "Polygon" } },
  { name: "a cloudy polygon", shape: { Subtype: "Polygon", ...CLOUD } },
])
  test(`appends a PDF with ${name} without points, with all its comments`, async ({ page }, testInfo) => {
    const blank = await PDFDocument.create();
    blank.addPage([595, 842]);
    const engineErrors = await openPdf(page, testInfo, await blank.save());
    const path = testInfo.outputPath("anhang.pdf");
    await writeFile(path, await pdfWithShape(shape));
    await page.getByTestId("append-pdf-input").setInputFiles(path);
    await expect(page.getByTestId("pdf-position")).toHaveText(/von 2$/);
    await expect(listed(page)).toHaveText(["Davor", "Form", "Danach"]);

    await save(page);
    expect(await stored(page)).toEqual([[], ["Davor", "Form", "Danach"]]);
    expect(engineErrors()).toEqual([]);
  });

for (const points of ["no points", "one point twice"])
  test(`a click on the corner of a cloudy polygon with ${points} leaves the editor working`, async ({
    page,
  }, testInfo) => {
    const shape = {
      Subtype: "Polygon",
      ...CLOUD,
      ...(points === "no points" ? {} : { Vertices: [72, 760, 72, 760] }),
    };
    const engineErrors = await openPdf(page, testInfo, await pdfWithShape(shape));
    await expect(listed(page)).toHaveText(["Davor", "Form", "Danach"]);
    const corner = await pagePoint(page, 74, 758);
    await page.mouse.click(corner.x, corner.y);
    await comments(page)
      .getByRole("article")
      .first()
      .getByRole("textbox")
      .fill("Antwort", { timeout: 10_000 });
    await comments(page).getByRole("button", { name: "Antworten", exact: true }).first().click();
    await save(page);
    expect((await stored(page)).flat()).toEqual(
      expect.arrayContaining(["Davor", "Form", "Danach", "Antwort"]),
    );
    expect(engineErrors()).toEqual([]);
  });
