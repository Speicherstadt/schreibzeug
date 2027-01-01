import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signUp,
  storedDocx,
  upload,
} from "./app";
import { canUndo, card, send, slowLine, texts, write } from "./comments-together";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/**
 * Anmerkungen, die jemand in einem anderen Programm angelegt hat und deren Autor (/T) in der Datei steht (#748). Eine
 * Anmerkung hat nur einen (ISO 32000-1, Tabelle 170): Wer den Kommentar schreibt, steht dort.
 */

/** „Jörg Fremd“, wie viele Programme es schreiben: ein Zeichen je Byte (PDFDocEncoding). */
const JOERG = PDFString.of("J\\366rg Fremd");
const ANNA = "Anna Berger";
const BEN = "Ben Krämer";

const KINDS = {
  note: { Subtype: "Text", Rect: [190, 610, 210, 630], Name: "Comment", Contents: PDFString.of("") },
  highlight: {
    Subtype: "Highlight",
    Rect: [100, 600, 300, 640],
    QuadPoints: [100, 640, 300, 640, 100, 600, 300, 600],
    C: [1, 1, 0],
  },
  shape: { Subtype: "Square", Rect: [100, 600, 300, 640], C: [1, 0, 0], IC: [1, 1, 0] },
};
const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];

/** Öffnet ein PDF mit dieser Anmerkung von Jörg und einer Antwort darauf von Carla, falls es eine gibt. */
const openForeign = async (page: Page, testInfo: TestInfo, top: object, answer?: string) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const add = (fields: object) =>
    pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields } as never));
  const ref = add({ ...top, T: JOERG });
  const reply = { ...KINDS.note, T: PDFString.of("Carla Fremd"), IRT: ref };
  const answers = answer ? [add({ ...reply, Contents: PDFString.of(answer) })] : [];
  sheet.node.set(PDFName.of("Annots"), pdf.context.obj([ref, ...answers]));
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, await pdf.save({ useObjectStreams: false }));
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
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

/** Autor und Text jeder Anmerkung in der Datei, die diese Person speichert. */
const stored = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await save(page);
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const textIn = (dict: PDFDict, key: string) =>
    (dict.lookup(PDFName.of(key)) as PDFString | undefined)?.decodeText() ?? "";
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => [textIn(dict, "T"), textIn(dict, "Contents")]);
};

/** Ben, mit eigenem Konto, im selben PDF wie Anna. */
const openAsBen = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signUp(ben, { ...own, name: BEN, email });
  const shares = `/api/nodes/${openFileId(anna)}/shares`;
  const shared = await anna.request.put(shares, { data: { email, role: "edit" } });
  expect(shared.ok(), await shared.text()).toBe(true);
  await ben.goto(anna.url());
  await expectEditorReady(ben, collectErrors(ben));
  await ben.getByRole("button", { name: /^Kommentare/ }).click();
  return ben;
};

for (const kind of kinds) {
  test(`a comment on a ${kind} someone else made is stored under the name of its writer`, async ({
    page,
  }, testInfo) => {
    await openForeign(page, testInfo, KINDS[kind]);
    await comment(page, "Bitte prüfen");
    expect(await stored(page)).toEqual([[ANNA, "Bitte prüfen"]]);

    await page.reload();
    await expectEditorReady(page, []);
    await page.getByRole("button", { name: /^Kommentare/ }).click();
    await expect(card(page)).toContainText("Bitte prüfen");
    await expect(card(page)).toContainText(ANNA);
  });

  test(`taking back a comment on a ${kind} leaves the name of whoever made it, whoever saves`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    await openForeign(anna, testInfo, KINDS[kind]);
    const ben = await openAsBen(anna, browser, testInfo);
    await comment(anna, "Von Anna");
    await expect(texts(ben)).toHaveText(["Von Anna"]);
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig", exact: true }).click();
    for (const page of [anna, ben]) await expect(card(page).getByText("Von Anna")).toHaveCount(0);
    for (const page of [anna, ben]) expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
  });
}

test("an answer changes no name, neither of the comment nor of the other answers", async ({
  page,
}, testInfo) => {
  await openForeign(page, testInfo, { ...KINDS.highlight, Contents: PDFString.of("Frage") }, "Von Carla");
  await write(page, "Von Anna");
  await send(page);
  await expect(texts(page)).toHaveText(["Frage", "Von Carla", "Von Anna"]);
  expect(await stored(page)).toEqual([
    ["Jörg Fremd", "Frage"],
    ["Carla Fremd", "Von Carla"],
    [ANNA, "Von Anna"],
  ]);
});

test("a comment on a highlight that has only an answer leaves the name on the answer", async ({
  page,
}, testInfo) => {
  await openForeign(page, testInfo, KINDS.highlight, "Von Carla");
  await comment(page, "Von Anna");
  expect(await stored(page)).toEqual([
    [ANNA, "Von Anna"],
    ["Carla Fremd", "Von Carla"],
  ]);
});

for (const kind of kinds)
  test(`two first comments on a ${kind} at the same moment keep their names, whoever saves`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const line = await slowLine(anna);
    await openForeign(anna, testInfo, KINDS[kind]);
    const ben = await openAsBen(anna, browser, testInfo);
    await canUndo(anna);
    line.hold();
    await comment(anna, "Von Anna");
    await comment(ben, "Von Ben");
    await line.othersFirst();
    line.release();
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
    for (const page of [anna, ben])
      expect(await stored(page)).toEqual([
        [BEN, "Von Ben"],
        [ANNA, "Von Anna"],
      ]);
  });

for (const [name, answer] of [
  ["highlight", undefined],
  ["highlight that had an answer", "Von Carla"],
] as const)
  test(`a deleted comment gives the ${name} back the name of whoever made it`, async ({ page }, testInfo) => {
    await openForeign(page, testInfo, KINDS.highlight, answer);
    await comment(page, "Von Anna");
    await card(page).getByRole("button", { name: "Kommentar löschen" }).click();
    await expect(card(page)).toHaveCount(0);
    expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
  });

test("a deleted comment gives the answered highlight back its name, whoever saves", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openForeign(anna, testInfo, KINDS.highlight, "Von Carla");
  const ben = await openAsBen(anna, browser, testInfo);
  await comment(anna, "Von Anna");
  await expect(texts(ben)).toHaveText(["Von Anna", "Von Carla"]);
  await card(anna).getByRole("button", { name: "Kommentar löschen" }).click();
  for (const page of [anna, ben]) await expect(card(page)).toHaveCount(0);
  for (const page of [anna, ben]) expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
});
