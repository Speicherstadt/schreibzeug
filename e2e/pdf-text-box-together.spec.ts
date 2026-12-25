import { expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { openFileId, save, storedDocx } from "./app";
import { click, pagePoint } from "./pdf-page";
import { openPdfTogether } from "./pdf-together";
import { test } from "./test";

/**
 * Textfelder auf der Seite zu zweit (#606): Keine Taste wartet auf das Relay, Escape übernimmt den Text, und
 * wer noch tippt, behält ihn (packages/editor-core/src/pdf-form-together.ts, pdf-typed.ts).
 */

const EMPTY = [560, 800] as const;
const TEXT = "Bitte bis Freitag unterschreiben";

const blank = async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]);
  return pdf.save();
};

/** Ab jetzt braucht jede Antwort des Relays so lange wie über eine schlechte Verbindung. */
const slowRelay = async (page: Page) => {
  const line = { delay: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => void setTimeout(() => socket.send(message), line.delay));
  });
  return () => {
    line.delay = 400;
  };
};

/** Der Text der Textfelder (Zeilen mit „|“ getrennt), ihre Mitte in ganzen PDF-Punkten und ob eins offen ist (pdf/src/annotations/freeText.js). */
const textBoxes = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type TextBox = {
      IsFreeText(): boolean;
      IsInTextBox(): boolean;
      GetDocContent(): { GetText(): string };
      GetRect(): [number, number, number, number];
    };
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): { annots: TextBox[] } } } }).Asc;
    const boxes = editor.getPDFDoc().annots.filter((annotation) => annotation.IsFreeText());
    return boxes.map((box) => {
      const [left, top, right, bottom] = box.GetRect();
      const centre = [Math.round((left + right) / 2), Math.round(842 - (top + bottom) / 2)] as const;
      return {
        text: box
          .GetDocContent()
          .GetText()
          .trimEnd()
          .replace(/[\r\n]+/g, "|"),
        isOpen: box.IsInTextBox(),
        centre,
      };
    });
  });
};

const expectText = async (who: Page, text: string) =>
  expect.poll(async () => (await textBoxes(who)).map((box) => box.text)).toEqual([text]);

const addTextBox = (page: Page) =>
  page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Textfeld", exact: true })
    .click();

const centreOfBox = async (page: Page) => {
  await expect.poll(async () => (await textBoxes(page)).length).toBe(1);
  const [box] = await textBoxes(page);
  if (!box) throw new Error("No text box on the page.");
  return box.centre;
};

const doubleClickBox = async (page: Page) => {
  const at = await pagePoint(page, ...(await centreOfBox(page)));
  await page.mouse.dblclick(at.x, at.y, { delay: 40 });
};

/** Ben schreibt etwas ans Ende des Textfelds und verlässt es. */
const addTo = async (ben: Page, text: string) => {
  await doubleClickBox(ben);
  await expect.poll(async () => (await textBoxes(ben))[0]?.isOpen).toBe(true);
  await ben.keyboard.press("End");
  await ben.keyboard.type(text, { delay: 80 });
  await click(ben, EMPTY);
};

/** Der Text der Textfelder in der gespeicherten Datei, wie ihn die Seite zeigt (ISO 32000-1, 12.5.6.6, RC). */
const storedTexts = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => dict.lookup(PDFName.of("RC")))
    .map((rich) => (rich instanceof PDFString || rich instanceof PDFHexString ? rich.decodeText() : ""))
    .map((rich) => rich.replace(/<[^>]*>|&#xD;/g, "").trim());
};

test("every key counts in a new text box and in one opened again, however slow the relay", async ({
  page,
  browser,
}, testInfo) => {
  const slowDown = await slowRelay(page);
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  slowDown();
  await addTextBox(page);
  await page.keyboard.type(TEXT, { delay: 90 });
  await expectText(page, TEXT);
  await click(page, EMPTY);
  await expectText(ben, TEXT);

  // Gleich nach dem Doppelklick, der es wieder öffnet.
  await doubleClickBox(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" und zurück", { delay: 90 });
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, `${TEXT} und zurück`);
  expect(errors()).toEqual([]);
});

test("a new line in a text box waits for nobody, and Escape or saving right after it shares the text", async ({
  page,
  browser,
}, testInfo) => {
  const slowDown = await slowRelay(page);
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  slowDown();
  await addTextBox(page);
  await page.keyboard.type("eins\nzwei\n", { delay: 90 });
  await page.keyboard.press("Escape");
  for (const who of [page, ben]) await expectText(who, "eins|zwei");

  await doubleClickBox(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("drei\nvier\n", { delay: 90 });
  await page.keyboard.press("ControlOrMeta+s");
  for (const who of [page, ben]) await expectText(who, "eins|zwei|drei|vier");
  expect(errors()).toEqual([]);
});

test("a new text box reaches everyone after someone else has deleted the one being typed into", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  await addTextBox(page);
  await page.keyboard.type("weg", { delay: 90 });
  await click(ben, await centreOfBox(ben));
  await ben.keyboard.press("Delete");
  await expect.poll(async () => (await textBoxes(page)).length).toBe(0);
  await click(page, EMPTY);
  await addTextBox(page);
  await page.keyboard.type("neu", { delay: 90 });
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, "neu");
  await save(ben);
  expect(await storedTexts(page)).toEqual(["neu"]);
  expect(errors()).toEqual([]);
});

test("Escape shares what is in the text box, so nobody writes over it", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  await addTextBox(page);
  await page.keyboard.type(TEXT, { delay: 40 });
  await page.keyboard.press("Escape");
  await expectText(ben, TEXT);
  await addTo(ben, ", danke");
  for (const who of [page, ben]) await expectText(who, `${TEXT}, danke`);
  await save(ben);
  expect(await storedTexts(page)).toEqual([`${TEXT}, danke`]);
  expect(errors()).toEqual([]);
});

test("whoever is typing into a text box keeps the text when someone else writes into it", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  await addTextBox(page);
  await Promise.all([
    page.keyboard.type(TEXT, { delay: 250 }),
    page.waitForTimeout(1_500).then(() => addTo(ben, "Be")),
  ]);
  await expectText(page, TEXT);
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT);
  await save(page);
  expect(await storedTexts(page)).toEqual([TEXT]);
  expect(errors()).toEqual([]);
});

test("no key is lost while someone else moves the text box", async ({ page, browser }, testInfo) => {
  const { ben, errors } = await openPdfTogether(page, browser, testInfo, await blank());
  await addTextBox(page);
  const moveBox = async () => {
    const centre = await centreOfBox(ben);
    await click(ben, centre);
    const from = await pagePoint(ben, ...centre);
    await ben.mouse.move(from.x, from.y);
    await ben.mouse.down();
    await ben.mouse.move(from.x + 60, from.y + 60, { steps: 6 });
    await ben.mouse.up();
    return centre;
  };
  const [, before] = await Promise.all([
    page.keyboard.type(TEXT, { delay: 150 }),
    page.waitForTimeout(1_000).then(moveBox),
  ]);
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT);
  const [after] = await textBoxes(page);
  expect(after?.centre[0]).toBeGreaterThan(before[0]);
  expect(await textBoxes(ben)).toEqual([after]);
  expect(errors()).toEqual([]);
});
