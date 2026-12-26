import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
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
import { pdfTool } from "./clipboard";
import { engineFrame } from "./engine-failure";
import { click, type Field, openField, pagePoint, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";
import { blankForm } from "./text-box-form";

/**
 * Zu zweit in ein Textfeld auf der Seite schreiben (#606), auch wenn das Relay langsam antwortet und jemand anderes
 * dasselbe Textfeld ändert, verschiebt oder löscht (packages/editor-core/src/pdf-form-together.ts,
 * pdf-typed-text-box.ts).
 */

const NAME: Field = { name: "name", at: [270, 773] };
const EMPTY = [560, 690] as const;

type Shown = { text: string; at: number[] };

/** Text und Rahmen jedes Textfelds, wie die Engine sie zeigt (pdf/src/annotations/freeText.js). */
const boxesOf = async (page: Page): Promise<Shown[]> =>
  (await engineFrame(page)).evaluate(() => {
    type Box = {
      IsFreeText(): boolean;
      GetRect(): number[];
      GetDocContent(): { GetText(o: object): string };
    };
    const { editor } = window as unknown as { editor: { getPDFDoc(): { annots: Box[] } } };
    return editor
      .getPDFDoc()
      .annots.filter((annot) => annot.IsFreeText())
      .map((box) => ({
        text: box.GetDocContent().GetText({ ParaSeparator: "\n" }).replace(/\n$/, ""),
        at: box.GetRect().map(Math.round),
      }));
  });
const textsOf = async (page: Page) => (await boxesOf(page)).map(({ text }) => text);

const isBoxOpen = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Doc = { mouseDownAnnot: { IsInTextBox?(): boolean } | null };
    const { editor } = window as unknown as { editor: { getPDFDoc(): Doc } };
    return editor.getPDFDoc().mouseDownAnnot?.IsInTextBox?.() === true;
  });

const storedTexts = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const annotations = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
  return annotations
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

/** Anna (`page`) und Ben haben das PDF offen; jede Nachricht zwischen Anna und dem Relay braucht `line.delay` ms hin und zurück. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const line = { delay: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => setTimeout(() => socket.send(message), line.delay / 2));
    socket.onMessage((message) => setTimeout(() => server.send(message), line.delay / 2));
  });
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, await blankForm(testInfo, NAME.name), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return {
    ben: ben.page,
    line,
    errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")),
  };
};

const middleOf = async (page: Page) => {
  const [left = 0, top = 0, right = 0, bottom = 0] = (await boxesOf(page))[0]?.at ?? [];
  return pagePoint(page, (left + right) / 2, 842 - (top + bottom) / 2);
};

/** Ein Doppelklick öffnet das Textfeld zum Schreiben. */
const openBox = async (page: Page) => {
  const at = await middleOf(page);
  await page.mouse.dblclick(at.x, at.y);
};

/** Ein Textfeld mit diesem Text, das beide sehen; niemand hat es offen. */
const boxFor = async (page: Page, ben: Page, text: string) => {
  await pdfTool(page, "Textfeld").click();
  await expect.poll(() => isBoxOpen(page)).toBe(true);
  await page.keyboard.type(text, { delay: 150 });
  await expect.poll(() => textsOf(page)).toEqual([text]);
  await page.waitForTimeout(500);
  await click(page, EMPTY);
  await expect.poll(() => textsOf(ben)).toEqual([text]);
  await save(page);
};

const TEXT = "Bitte bis Freitag unterschreiben";

for (const [pause, delay] of [
  [40, 200],
  [120, 400],
] as const)
  test(`every key counts in a text box, one every ${pause} ms and the relay ${delay} ms away`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, line, errors } = await openTogether(page, browser, testInfo);
    line.delay = delay;
    await pdfTool(page, "Textfeld").click();
    await expect.poll(() => isBoxOpen(page)).toBe(true);
    await page.keyboard.type(`${TEXT}xy`, { delay: pause });
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Danke", { delay: pause });
    await click(page, EMPTY);
    for (const who of [page, ben]) await expect.poll(() => textsOf(who)).toEqual([`${TEXT}\nDanke`]);
    await save(page);
    expect(await storedTexts(page)).toEqual([`${TEXT}\rDanke`]);
    expect(errors()).toEqual([]);
  });

test("the first keys count when a text box is opened again, the relay 400 ms away", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort");
  line.delay = 400;
  await openBox(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" und Datum", { delay: 40 });
  await click(page, EMPTY);
  for (const who of [page, ben]) await expect.poll(() => textsOf(who)).toEqual(["Ort und Datum"]);
  // Rückgängig nimmt den Text auch bei der anderen Person zurück.
  await page.waitForTimeout(1_500);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  for (const who of [page, ben]) await expect.poll(() => textsOf(who)).toEqual(["Ort"]);
  expect(errors()).toEqual([]);
});

test("text saved right after the last key reaches the other person and stays when they save", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(page, browser, testInfo);
  line.delay = 200;
  await pdfTool(page, "Textfeld").click();
  await expect.poll(() => isBoxOpen(page)).toBe(true);
  await page.keyboard.type(TEXT, { delay: 40 });
  await page.keyboard.press("Control+s");
  await expect.poll(() => textsOf(ben)).toEqual([TEXT]);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
  await save(ben);
  expect(await storedTexts(page)).toEqual([TEXT]);
});

test("a word of an input method counts in a text box while the relay is slow", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line } = await openTogether(page, browser, testInfo);
  line.delay = 400;
  await pdfTool(page, "Textfeld").click();
  await expect.poll(() => isBoxOpen(page)).toBe(true);
  await page.keyboard.type("Ort ", { delay: 40 });
  const input = await page.context().newCDPSession(page);
  for (const text of ["K", "Ki", "Kiel"])
    await input.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  // Unbestätigt: Speichern übernimmt es.
  await page.keyboard.press("Control+s");
  await expect.poll(() => textsOf(ben)).toEqual(["Ort Kiel"]);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
  expect(await storedTexts(page)).toEqual(["Ort Kiel"]);
});

test("whoever is typing into a text box keeps the text when someone else changes it", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort und Datum");
  await openBox(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" bitte", { delay: 80 });
  await openBox(ben);
  await ben.keyboard.press("Control+a");
  await ben.keyboard.type("B", { delay: 80 });
  await click(ben, EMPTY);
  await save(ben);
  await page.waitForTimeout(1_000);
  await page.keyboard.type(" eintragen", { delay: 80 });
  await page.keyboard.press("Backspace");
  await click(page, EMPTY);
  for (const who of [page, ben])
    await expect.poll(() => textsOf(who)).toEqual(["Ort und Datum bitte eintrage"]);
  await save(page);
  expect(await storedTexts(page)).toEqual(["Ort und Datum bitte eintrage"]);
  expect(errors()).toEqual([]);
});

test("an open text box nobody has typed into shows what someone else writes", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort und Datum");
  await openBox(page);
  await openBox(ben);
  await ben.keyboard.press("Control+a");
  await ben.keyboard.type("Be", { delay: 80 });
  await click(ben, EMPTY);
  await save(ben);
  await expect.poll(() => textsOf(page)).toEqual(["Be"]);
  await page.keyboard.type("n", { delay: 80 });
  await click(page, EMPTY);
  for (const who of [page, ben]) await expect.poll(() => textsOf(who)).toEqual(["Ben"]);
  expect(errors()).toEqual([]);
});

test("two people who leave the same text box at once see the same", async ({ page, browser }, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort");
  await openBox(page);
  await openBox(ben);
  line.delay = 400;
  await page.keyboard.press("End");
  await page.keyboard.type(" Anna", { delay: 40 });
  await ben.keyboard.press("End");
  await ben.keyboard.type(" Ben", { delay: 40 });
  await Promise.all([click(page, EMPTY), click(ben, EMPTY)]);
  // Anna öffnet gleich ein anderes Feld: Dann schützt die Engine ihren Wert nicht mehr.
  await click(page, NAME.at);
  await page.waitForTimeout(3_000);
  const [shown] = await textsOf(page);
  expect(["Ort Anna", "Ort Ben"]).toContain(shown);
  expect(await textsOf(ben)).toEqual([shown]);
  await save(page);
  expect(await storedTexts(page)).toEqual([shown]);
  expect(errors()).toEqual([]);
});

test("a text box moved while someone types into it is the same for both", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort");
  await openBox(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" und", { delay: 80 });
  const before = (await boxesOf(page))[0]?.at;
  const at = await middleOf(ben);
  await ben.mouse.click(at.x, at.y);
  await ben.mouse.move(at.x, at.y);
  await ben.mouse.down();
  await ben.mouse.move(at.x + 60, at.y + 90, { steps: 8 });
  await ben.mouse.up();
  await expect.poll(async () => (await boxesOf(ben))[0]?.at).not.toEqual(before);
  await page.waitForTimeout(1_500);
  await page.keyboard.type(" Datum", { delay: 80 });
  await click(page, EMPTY);
  await expect.poll(() => textsOf(ben)).toEqual(["Ort und Datum"]);
  expect((await boxesOf(page))[0]?.at).not.toEqual(before);
  expect(await boxesOf(ben)).toEqual(await boxesOf(page));
  expect(errors()).toEqual([]);
});

test("a text box deleted while someone types into it is gone for both, and comes back with the text", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await boxFor(page, ben, "Ort");
  await openBox(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" und", { delay: 80 });
  const at = await middleOf(ben);
  await ben.mouse.click(at.x, at.y);
  await ben.keyboard.press("Delete");
  for (const who of [ben, page]) await expect.poll(() => boxesOf(who)).toEqual([]);
  await page.keyboard.type("x", { delay: 80 });
  await openField(page, NAME);
  await typeIntoField(page, NAME.name, "Anna");
  await click(page, EMPTY);
  await expect.poll(() => textIn(ben, NAME)).toBe("Anna");
  await ben.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  for (const who of [page, ben]) await expect.poll(() => textsOf(who)).toEqual(["Ort und"]);
  await save(ben);
  expect(await storedTexts(page)).toEqual(["Ort und"]);
  expect(errors()).toEqual([]);
});
