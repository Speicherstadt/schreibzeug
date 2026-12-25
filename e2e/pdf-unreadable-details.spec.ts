import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";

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

/** Was in der zweiten Anmerkung unter diesem Schlüssel steht. */
const detailIn = async (file: Uint8Array, [key, ...inner]: string[]) => {
  const pdf = await PDFDocument.load(file);
  const annotation = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).lookup(1, PDFDict);
  const read = (dict: PDFDict, name = "") => dict.lookup(PDFName.of(name));
  const found = inner.reduce<unknown>((dict, name) => read(dict as PDFDict, name), read(annotation, key));
  return String(found);
};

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
    name: "a stamp the engine cannot draw anew",
    annotation: { Subtype: "Stamp", OMetadata: PDFString.of('{"isOO":true}') },
    // `OMetadata` legt nur die Engine selbst an; ohne Aussehen (`AP`) schreibt sie den Stempel ohne sie neu.
    detail: ["Subtype"],
  },
])
  test(`lists all comments of a PDF with ${name}, and keeps it in the file`, async ({ page }, testInfo) => {
    const original = await pdfWith(annotation);
    const path = testInfo.outputPath("fremd.pdf");
    await writeFile(path, original);
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, path, "fremd.pdf");
    await openDocument(page, "fremd.pdf", errors);
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    const comments = page.getByRole("complementary");
    const listed = comments.getByRole("article").locator("p");
    await expect(listed).toHaveText(["Davor", "Dazwischen", "Danach"]);

    await page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Notiz", exact: true })
      .click();
    await page.getByLabel("Notiz zur Seite").fill("Neu");
    await comments.getByRole("button", { name: "Kommentieren", exact: true }).click();
    await save(page);
    const saved = await storedDocx(page, openFileId(page));
    expect(await detailIn(saved, detail)).toBe(await detailIn(original, detail));
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
