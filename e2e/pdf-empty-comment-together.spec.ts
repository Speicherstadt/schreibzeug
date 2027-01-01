import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { canUndo, card, send, slowLine, texts, write } from "./comments-together";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Zwei Personen an einer Anmerkung, deren Text leer ist (#542): Notiz, oder Markierung mit einer Antwort (pdf-replies.ts). */

const NOTE = { Subtype: "Text", Rect: [190, 610, 210, 630], Name: "Comment", Contents: PDFString.of("") };
const HIGHLIGHT = {
  Subtype: "Highlight",
  Rect: [100, 600, 300, 640],
  QuadPoints: [100, 640, 300, 640, 100, 600, 300, 600],
  C: [1, 1, 0],
};

/** Anna (ihre Leitung lässt sich anhalten) und Ben haben ein PDF mit dieser Anmerkung und ihren Antworten offen. */
const openTogether = async (
  anna: Page,
  browser: Browser,
  testInfo: TestInfo,
  top: object,
  answers: string[] = [],
) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const add = (fields: object) =>
    pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields } as never));
  const ref = add(top);
  const replies = answers.map((text) => add({ ...NOTE, Contents: PDFString.of(text), IRT: ref }));
  sheet.node.set(PDFName.of("Annots"), pdf.context.obj([ref, ...replies]));
  const path = testInfo.outputPath("leer.pdf");
  await writeFile(path, await pdf.save({ useObjectStreams: false }));

  const line = await slowLine(anna);
  const errors = collectErrors(anna);
  await openOwnFolder(anna, testInfo);
  await upload(anna, path, "leer.pdf");
  await openDocument(anna, "leer.pdf", errors);
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  for (const page of [anna, ben]) await page.getByRole("button", { name: /^Kommentare/ }).click();
  await canUndo(anna);
  return { ben, line };
};

const comment = async (page: Page, text: string) => {
  await page.bringToFront();
  const point = await pagePoint(page, 200, 620);
  await page.mouse.move(point.x, point.y + 30);
  await page.mouse.click(point.x, point.y);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(card(page)).toContainText(text);
};
const answer = async (page: Page, text: string) => {
  await page.bringToFront();
  await write(page, text);
  await send(page);
  await expect(card(page)).toContainText(text);
};
const remove = async (page: Page) => {
  await page.bringToFront();
  await card(page).getByRole("button", { name: "Kommentar löschen" }).click();
  await expect(card(page)).toHaveCount(0);
};
const undo = async (page: Page) => {
  await page.bringToFront();
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
};

/** Die Anmerkungen mit Text in der Datei, die diese Person speichert. */
const stored = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await save(page);
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const textIn = (dict: PDFDict, key: string) =>
    (dict.lookup(PDFName.of(key)) as PDFString | undefined)?.decodeText();
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => ({
      text: textIn(dict, "Contents"),
      date: textIn(dict, "M"),
      user: textIn(dict, "OUserID"),
      name: textIn(dict, "T"),
    }));
};

test("a first comment stays when someone else deletes the card without a text at the same moment", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(anna, browser, testInfo, HIGHLIGHT, ["Von Carl"]);
  await expect(texts(ben)).toHaveText(["", "Von Carl"]);
  line.hold();
  await comment(anna, "Von Anna");
  await remove(ben);
  await line.othersFirst();
  line.release();
  await expect.soft(texts(ben)).toHaveText(["Von Anna"]);
  await expect.soft(texts(anna)).toHaveText(["Von Anna"]);
  expect((await stored(ben)).map(({ text }) => text)).toContain("Von Anna");
});

test("everyone sees the same when someone deletes that card and comments while a first comment is on its way", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(anna, browser, testInfo, HIGHLIGHT, ["Von Carl"]);
  await expect(texts(ben)).toHaveText(["", "Von Carl"]);
  line.hold();
  await comment(anna, "Von Anna");
  await remove(ben);
  await line.othersFirst();
  // Zählt neu: Jetzt soll Bens Kommentar zuerst dort sein.
  line.hold();
  await comment(ben, "Von Ben");
  await line.othersFirst();
  line.release();
  for (const page of [ben, anna]) await expect(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
  for (const page of [ben, anna])
    expect((await stored(page)).map(({ text }) => text)).toEqual(["Von Ben", "Von Anna"]);
});

test("a first comment taken back after someone deleted the card leaves no empty one", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(anna, browser, testInfo, HIGHLIGHT, ["Von Carl"]);
  await expect(texts(ben)).toHaveText(["", "Von Carl"]);
  line.hold();
  await remove(anna);
  await comment(ben, "Von Ben");
  await line.othersFirst();
  line.release();
  for (const page of [ben, anna]) await expect(texts(page)).toHaveText(["Von Ben"]);
  await canUndo(ben);
  await undo(ben);
  for (const page of [ben, anna]) await expect(card(page)).toHaveCount(0);
});

test("an answer taken back stays away when two first comments cross", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(anna, browser, testInfo, NOTE);
  await answer(ben, "Zurückgenommen");
  await expect(card(anna)).toContainText("Zurückgenommen");
  await canUndo(anna);
  line.hold();
  await comment(anna, "Von Anna");
  await canUndo(ben);
  await undo(ben);
  await expect(texts(ben)).toHaveText([""]);
  await line.othersFirst();
  // Zählt neu: Jetzt soll Bens Kommentar zuerst dort sein.
  line.hold();
  await comment(ben, "Von Ben");
  await line.othersFirst();
  line.release();
  for (const page of [ben, anna]) {
    await expect.soft(card(page)).toContainText("Von Ben");
    await expect.soft(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
  }
  expect((await stored(ben)).map(({ text }) => text)).toEqual(["Von Ben", "Von Anna"]);
});

test("a first comment keeps its date and person beside an answer written at the same moment", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(anna, browser, testInfo, NOTE);
  await answer(ben, "Erste Antwort");
  await expect(card(anna)).toContainText("Erste Antwort");
  await canUndo(anna);
  line.hold();
  await answer(anna, "Zweite Antwort");
  await comment(ben, "Von Ben");
  await line.othersFirst();
  line.release();
  for (const page of [anna, ben])
    await expect(texts(page)).toHaveText(["Von Ben", "Erste Antwort", "Zweite Antwort"]);
  for (const page of [anna, ben])
    expect.soft((await stored(page))[0]).toEqual({
      text: "Von Ben",
      date: expect.stringMatching(/^D:20/),
      user: expect.stringMatching(/./),
      name: "Anna Berger",
    });
});

test("a first comment taken back leaves no person in the file, whoever saves", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(anna, browser, testInfo, NOTE);
  await comment(anna, "Von Anna");
  await expect(texts(ben)).toHaveText(["Von Anna"]);
  await canUndo(anna);
  await undo(anna);
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText([""]);
  for (const page of [anna, ben])
    expect.soft(await stored(page)).toMatchObject([{ text: "", date: undefined, user: undefined }]);
});
