import { expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, type PDFObject, PDFString } from "pdf-lib";
import { openFileId, save, storedDocx } from "./app";
import { encryptedPdf } from "./encrypted-pdf";
import { decoded, openForeignPdf, pdfWithNotes, saveAsNewPdf } from "./foreign-notes";
import { type Field, openField, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Was niemand geändert hat, steht nach dem Speichern so im PDF wie vorher (#623, engine/scripts/keep-pdf-strings.ts):
 * x2t machte aus „Cärl“ in PDFDocEncoding „CÃ¤rl“ und mit jedem Speichern mehr.
 */

const FIELD: Field = { name: "feld", at: [270, 773] };

/** „Cärl“, wie viele Programme es schreiben: ein Zeichen je Byte (PDFDocEncoding), in Klammern. */
const CARL = PDFString.of("C\\344rl");
/** „Cärl“ als UTF-16BE und als UTF-8, beide mit Kennung, und hexadezimal. */
const UTF16 = PDFString.of("\\376\\377\\000C\\000\\344\\000r\\000l");
const UTF8 = PDFString.of("\\357\\273\\277C\\303\\244rl");
const HEX = PDFHexString.of("43E4726C");
/** Das schreibende Programm; x2t trägt beim Speichern sich selbst ein und dieses als Ersteller. */
const WORD = PDFString.of("Microsoft\\256 Office Word 2007");
/** Kein Text, sondern Bytes: die Farben Weiß und Rot einer Palette, die Kennung der Datei. */
const PALETTE = PDFString.of("\\377\\377\\377\\377\\000\\000");
const ID = PDFString.of("\\344\\001\\000\\377abc");

/** Ein PDF mit einem Formularfeld, zwei Notizen, einer Antwort, einem Lesezeichen und benannten Zielen. */
const foreignPdf = async () => {
  const pdf = await PDFDocument.create();
  const { context, catalog } = pdf;
  const sheet = pdf.addPage([595, 842]);
  const field = pdf.getForm().createTextField(FIELD.name);
  field.addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  field.acroField.dict.set(PDFName.of("TU"), CARL);
  const add = (dict: Record<string, unknown>) => {
    const ref = context.register(context.obj(dict as never));
    sheet.node.addAnnot(ref);
    return ref;
  };
  const note = { Type: "Annot", Subtype: "Text", Contents: CARL, Subj: CARL };
  const first = add({ ...note, Rect: [50, 700, 70, 720], T: CARL });
  add({ ...note, Rect: [50, 700, 70, 720], T: CARL, IRT: first });
  add({ ...note, Rect: [50, 600, 70, 620], T: UTF16 });
  add({ Type: "Annot", Subtype: "Link", Rect: [50, 500, 70, 520], Dest: CARL });
  sheet.node.set(
    PDFName.of("Resources"),
    context.obj({ ColorSpace: { Farben: ["Indexed", "DeviceRGB", 1, PALETTE] } } as never),
  );
  const outlines = context.nextRef();
  const entry = context.register(
    context.obj({ Title: CARL, Parent: outlines, Dest: [sheet.ref, "Fit"] } as never),
  );
  context.assign(outlines, context.obj({ Type: "Outlines", First: entry, Last: entry, Count: 1 } as never));
  catalog.set(PDFName.of("Outlines"), outlines);
  catalog.set(PDFName.of("PageLabels"), context.obj({ Nums: [0, { S: "D", P: CARL }] } as never));
  catalog.set(PDFName.of("Names"), context.obj({ Dests: { Names: [CARL, [sheet.ref, "Fit"]] } } as never));
  const info = context.lookup(context.trailerInfo.Info, PDFDict);
  for (const [key, value] of Object.entries({
    Title: CARL,
    Author: UTF16,
    Subject: UTF8,
    Keywords: HEX,
    Producer: WORD,
  }))
    info.set(PDFName.of(key), value);
  context.trailerInfo.ID = context.obj([ID, ID]);
  return pdf.save({ useObjectStreams: false });
};

/** Alle Zeichenketten unter `object`, der Reihe nach, mit ihrem Schlüssel; Verweisen folgt es nicht. */
const stringsIn = (object: PDFObject | undefined, path = ""): string[] => {
  if (object instanceof PDFString || object instanceof PDFHexString) return [`${path} ${decoded(object)}`];
  if (object instanceof PDFArray) return object.asArray().flatMap((item) => stringsIn(item, path));
  if (object instanceof PDFDict)
    return object.entries().flatMap(([key, value]) => stringsIn(value, `${path}${key.asString()}`));
  return [];
};

/** Was davon nicht die Zeit des Speicherns, das schreibende Programm oder das Aussehen des Felds ist. */
const WRITTEN_BY_SAVING = /\/(ModDate|CreationDate|M|Creator|Producer|NM|DA|V|OUserID|OMetadata|RC|DS) /;

const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false });

const bytesOf = (array: PDFArray, index: number) =>
  Buffer.from(array.lookup(index, PDFString, PDFHexString).asBytes()).toString("hex");

/** Was zur ersten Seite gehört und deshalb auch in einer neuen Datei aus dieser Seite steht. */
const pageTextsOf = ({ context, catalog }: PDFDocument) => {
  const page = catalog.Pages().Kids().lookup(0, PDFDict);
  const annotations = page.lookup(PDFName.of("Annots"), PDFArray).asArray();
  const colours = page.lookup(PDFName.of("Resources"), PDFDict).lookup(PDFName.of("ColorSpace"), PDFDict);
  return {
    texts: [
      ...stringsIn(catalog.getAcroForm()?.getFields()[0]?.[0].dict, "/Fields"),
      ...annotations.flatMap((ref, index) => stringsIn(context.lookup(ref), `/Annots${index}`)),
    ]
      .filter((line) => !WRITTEN_BY_SAVING.test(line))
      .sort(),
    palette: bytesOf(colours.lookup(PDFName.of("Farben"), PDFArray), 3),
  };
};

const textsOf = async (bytes: Uint8Array) => {
  const pdf = await load(bytes);
  const { context, catalog } = pdf;
  const { Info, ID: ids } = context.trailerInfo;
  const bookmark = catalog.lookup(PDFName.of("Outlines"), PDFDict).lookup(PDFName.of("First"));
  const { texts, palette } = pageTextsOf(pdf);
  const kept = [
    ...stringsIn(context.lookup(Info)),
    ...["PageLabels", "Names"].flatMap((key) => stringsIn(catalog.lookup(PDFName.of(key)), `/${key}`)),
    ...stringsIn(bookmark, "/Outlines"),
  ].filter((line) => !WRITTEN_BY_SAVING.test(line));
  return { texts: [...kept, ...texts].sort(), palette, id: bytesOf(context.lookup(ids, PDFArray), 0) };
};

const rotatePage = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Seiten", exact: true }).click();
  await page.getByRole("menuitem", { name: "Nach rechts drehen" }).click();
};

test("saving a PDF twice keeps every string nobody changed", async ({ page }, testInfo) => {
  const original = await foreignPdf();
  const before = await textsOf(original);
  expect(before.texts).toEqual(expect.arrayContaining(["/Title Cärl", "/Subject Cärl", "/Fields/TU Cärl"]));

  await openForeignPdf(page, testInfo, original);
  await openField(page, FIELD);
  await typeIntoField(page, FIELD.name, "Käse");
  await rotatePage(page);
  await save(page);
  const once = await storedDocx(page, openFileId(page));
  expect(await textsOf(once)).toEqual(before);
  const { context } = await load(once);
  const info = stringsIn(context.lookup(context.trailerInfo.Info));
  expect(info).toContain("/Creator Microsoft® Office Word 2007");
  // Angehängt, nicht neu geschrieben: Eine Unterschrift über die alten Bytes gilt weiter.
  expect(Buffer.from(once.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);

  await page.reload();
  await expect(page.getByTestId("pdf-position")).toHaveText(/Seite 1 von 1/);
  await rotatePage(page);
  await save(page);
  expect(await textsOf(await storedDocx(page, openFileId(page)))).toEqual(before);
});

test("a page saved as a new PDF keeps every string nobody changed", async ({ page }, testInfo) => {
  const original = await foreignPdf();
  const before = pageTextsOf(await load(original));
  expect(before.texts).toEqual(
    expect.arrayContaining(["/Annots1/T Cärl", "/Annots3/T Cärl", "/Fields/TU Cärl"]),
  );

  await openForeignPdf(page, testInfo, original);
  await openField(page, FIELD);
  await typeIntoField(page, FIELD.name, "Käse");
  await rotatePage(page);
  expect(pageTextsOf(await load(await saveAsNewPdf(page)))).toEqual(before);
});

/** Die Engine hängt an den Namen der Felder aus einem angehängten PDF etwas an, je nach Schreibweise anders. */
test("a page of an appended PDF keeps the umlauts in its fields' names in a new PDF", async ({
  page,
}, testInfo) => {
  const other = await PDFDocument.create();
  const sheet = other.addPage([595, 842]);
  for (const [index, name] of [CARL, UTF16].entries()) {
    const field = other.getForm().createTextField(`feld${index}`);
    field.addToPage(sheet, { x: 60, y: 700 - index * 60, width: 420, height: 26 });
    field.acroField.dict.set(PDFName.of("T"), name);
  }
  await openForeignPdf(page, testInfo, await pdfWithNotes([]));
  await page.getByTestId("append-pdf-input").setInputFiles({
    name: "anhang.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await other.save({ useObjectStreams: false })),
  });
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 2 von 2");

  const fields = (await load(await saveAsNewPdf(page))).getForm().getFields();
  expect(fields.map((field) => field.getName())).toEqual([
    expect.stringMatching(/^Cärl_\w+$/),
    expect.stringMatching(/^Cärl_\w+$/),
  ]);
});

test("an encrypted PDF opens again after saving, with the same names", async ({ page }, testInfo) => {
  const names = { title: "C\xe4rl", author: "\xdcber", text: "K\xe4se" };
  await openForeignPdf(page, testInfo, encryptedPdf(names));
  await rotatePage(page);
  await save(page);

  // Verschlüsselt wird mit der Kennung der Datei: War sie verändert, ging die Datei nicht mehr auf.
  await page.reload();
  await expect(page.getByTestId("pdf-position")).toHaveText(/Seite 1 von 1/);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  const card = page.getByRole("complementary").getByRole("article");
  await expect(card).toContainText("Käse");
  await expect(card).toContainText("Über");
});
