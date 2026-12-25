import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

/** Kommentare an Markierungen und Formen löschen, so wie es danach in der Datei steht. */

type Fields = Record<string, unknown>;

const comments = (page: Page) => page.getByRole("complementary");
const card = (page: Page, text: string) => comments(page).getByRole("article").filter({ hasText: text });
const showComments = (page: Page) => page.getByRole("button", { name: "Kommentare", exact: true }).click();
const remove = (page: Page, text: string) =>
  card(page, text).getByRole("button", { name: "Kommentar löschen", exact: true }).click();

const note: Fields = { Subtype: "Text", Rect: [400, 760, 420, 780], Contents: PDFString.of("Notiz") };
const text = "Kommentar der Form";
const SHAPES: Array<{ name: string; shape: Fields }> = [
  { name: "a polygon", shape: { Subtype: "Polygon", Vertices: [80, 710, 200, 710, 150, 750] } },
  {
    name: "a highlight",
    shape: { Subtype: "Highlight", QuadPoints: [72, 720, 240, 720, 72, 700, 240, 700], C: [1, 1, 0] },
  },
];

/** Öffnet ein PDF mit einer Notiz und dieser Form und zeigt seine Kommentare. */
const openWith = async (page: Page, testInfo: TestInfo, shape: Fields) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  for (const fields of [note, { Rect: [72, 700, 240, 760], ...shape }])
    sheet.node.addAnnot(pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields } as never)));
  const path = testInfo.outputPath("formen.pdf");
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formen.pdf");
  await openDocument(page, "formen.pdf", errors);
  await showComments(page);
  await expect(card(page, "Notiz")).toHaveCount(1);
  return errors;
};

/** Die Texte der Anmerkungen in der gespeicherten Datei, ohne Popups. */
const stored = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return (pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText() ?? "");
};

for (const { name, shape } of SHAPES)
  test(`a deleted comment on ${name} stays deleted, and Undo brings it back`, async ({ page }, testInfo) => {
    const errors = await openWith(page, testInfo, { Contents: PDFString.of(text), ...shape });
    await remove(page, text);
    await expect(card(page, text)).toHaveCount(0);
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(card(page, text)).toHaveCount(1);
    await save(page);
    expect(await stored(page)).toEqual(["Notiz", text]);

    await remove(page, text);
    await expect(card(page, text)).toHaveCount(0);
    await save(page);
    expect(await stored(page)).toEqual(["Notiz", ""]);

    const url = page.url();
    await page.goto("/");
    await page.goto(url);
    await expectEditorReady(page, errors);
    await showComments(page);
    await expect(comments(page).getByRole("article")).toHaveText([/Notiz/]);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("a comment someone else has deleted is gone from the file, whoever saves it", async ({
  page,
  browser,
}, testInfo) => {
  const errors = await openWith(page, testInfo, { Contents: PDFString.of(text), Subtype: "Square" });
  const ben = await openAs(browser, page.url(), testInfo);
  await showComments(ben.page);
  await page.bringToFront();
  await remove(page, text);
  await expect(card(ben.page, text)).toHaveCount(0);
  await ben.page.bringToFront();
  await save(ben.page);
  expect(await stored(ben.page)).toEqual(["Notiz", ""]);
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("a shape with an empty text from another program has no comment", async ({ page }, testInfo) => {
  const errors = await openWith(page, testInfo, { Contents: PDFString.of(""), Subtype: "Square" });
  await expect(comments(page).getByRole("article")).toHaveText([/Notiz/]);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
