import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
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
import { click, clickMark, type Field, fieldState, openField, pagePoint, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Mehrere Zeilen in Felder und Textfelder eines PDFs einfügen (packages/editor-core/src/pdf-paste.ts, #519).
 * Greift der Eingriff nach einem Update der Engine nicht mehr, werden diese Tests rot.
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const LINES: Field = { name: "mehrzeilig", at: [200, 710] };
const SMALL: Field = { name: "ohne-scrollen", at: [200, 520] };
const LINE: Field = { name: "einzeilig", at: [200, 595] };
const SHORT: Field = { name: "drei-zeichen", at: [200, 455] };

const openFields = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const lines = pdf.getForm().createTextField(LINES.name);
  lines.enableMultiline();
  lines.addToPage(sheet, { x: 100, y: 650, width: 300, height: 120 });
  pdf.getForm().createTextField(LINE.name).addToPage(sheet, { x: 100, y: 580, width: 300, height: 30 });
  const small = pdf.getForm().createTextField(SMALL.name);
  small.enableMultiline();
  small.disableScrolling();
  small.addToPage(sheet, { x: 100, y: 500, width: 300, height: 40 });
  small.setFontSize(14);
  const short = pdf.getForm().createTextField(SHORT.name);
  short.disableScrolling();
  short.setMaxLength(3);
  short.addToPage(sheet, { x: 100, y: 440, width: 300, height: 30 });
  const path = testInfo.outputPath("felder.pdf");
  await writeFile(path, await pdf.save());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "felder.pdf");
  await openDocument(page, "felder.pdf", collectErrors(page));
};

type Copied = { text?: string; html?: string };
const copy = (page: Page, copied: Copied) =>
  page.evaluate(async ({ text, html }) => {
    const blob = (type: string, content: string) => [type, new Blob([content], { type })] as const;
    const formats = [...(text ? [blob("text/plain", text)] : []), ...(html ? [blob("text/html", html)] : [])];
    await navigator.clipboard.write([new ClipboardItem(Object.fromEntries(formats))]);
  }, copied);

const pasteInto = async (page: Page, field: Field, copied: Copied) => {
  await copy(page, copied);
  await openField(page, field);
  await page.keyboard.press("Control+v");
  await expect.poll(async () => (await fieldState(page, field.name)).text).toContain("drei");
};

const linesOf = (text: string | undefined) => text?.split(/\r\n|\r|\n/);
const stored = async (page: Page) => {
  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  return {
    lines: linesOf(form.getTextField(LINES.name).getText()),
    line: form.getTextField(LINE.name).getText(),
  };
};

const PARAGRAPHS = "<p>eins</p><p>zwei</p><p>drei</p>";
for (const [name, copied] of [
  ["plain text", { text: "eins\nzwei\ndrei" }],
  ["plain text from Windows", { text: "eins\r\nzwei\r\ndrei\r\n" }],
  ["a web page", { text: "eins\nzwei\ndrei", html: PARAGRAPHS }],
] as const)
  test(`pasted lines from ${name} stay lines in a multi-line field, and are words in a single line`, async ({
    page,
  }, testInfo) => {
    await openFields(page, testInfo);
    await pasteInto(page, LINES, copied);
    await pasteInto(page, LINE, copied);
    await save(page);
    const pasted = { lines: ["eins", "zwei", "drei"], line: "eins zwei drei" };
    expect(await stored(page)).toEqual(pasted);

    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    await openField(page, LINES);
    expect(linesOf((await fieldState(page, LINES.name)).text)).toEqual(pasted.lines);
  });

test("a web page without its plain text still brings its lines", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await pasteInto(page, LINES, { html: "<p>eins</p><p>zwei<br>drei</p>" });
  expect(linesOf((await fieldState(page, LINES.name)).text)).toEqual(["eins", "", "zwei", "drei"]);
});

test("a paste that still loads its fonts goes into its field, not the next", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, LINES);
  await page.route(/fonts/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  const fonts = page.waitForRequest(/fonts/);
  await copy(page, { text: "안녕\n세계" });
  await page.keyboard.press("Control+v");
  await fonts;
  await page.keyboard.press("Tab");
  await expect.poll(async () => linesOf((await fieldState(page, LINES.name)).text)).toEqual(["안녕", "세계"]);
  await page.keyboard.press("Tab");
  await save(page);
  expect(await stored(page)).toEqual({ lines: ["안녕", "세계"], line: undefined });
});

test("lines that do not fit into a field without scrolling are put into one", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await pasteInto(page, SMALL, { text: "eins\nzwei\ndrei" });
  expect((await fieldState(page, SMALL.name)).text).toBe("eins zwei drei");
});

const smallText = async (page: Page) => (await fieldState(page, SMALL.name)).text;

test("lines that do not fit replace what is marked, also after Tab", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, SMALL);
  await typeIntoField(page, SMALL.name, "alt");
  await openField(page, LINE);
  await page.keyboard.press("Tab");
  await expect.poll(() => fieldState(page, SMALL.name)).toMatchObject({ open: true, clickable: true });
  await page.keyboard.press("Control+a");
  await expect.poll(async () => (await fieldState(page, SMALL.name)).selected.trim()).toBe("alt");
  await copy(page, { text: "eins\nzwei\ndrei" });
  await page.keyboard.press("Control+v");
  await expect.poll(() => smallText(page)).toContain("drei");
  expect(await smallText(page)).toBe("eins zwei drei");
  await page.keyboard.press("Control+z");
  await expect.poll(() => smallText(page)).toBe("alt");
});

for (const [name, before] of [
  ["an empty field", ""],
  ["a filled field", "vorher "],
] as const)
  test(`lines that do not fit reach ${name} while someone else has the PDF open`, async ({
    page,
    browser,
  }, testInfo) => {
    await openFields(page, testInfo);
    await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await openField(page, SMALL);
    await typeIntoField(page, SMALL.name, before);
    await copy(page, { text: "eins\nzwei\ndrei" });
    await page.keyboard.press("Control+v");
    await expect.poll(() => smallText(page)).toBe(`${before}eins zwei drei`);
  });

test("a paste that a full field refuses leaves no step for Strg+Z", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, SHORT);
  await typeIntoField(page, SHORT.name, "abc");
  await copy(page, { text: "x\ny" });
  await page.keyboard.press("Control+v");
  // Dass nichts ankommt, ist nirgends zu sehen; die Zeit reicht der Engine dafür.
  await page.waitForTimeout(600);
  await expect
    .poll(() => fieldState(page, SHORT.name))
    .toMatchObject({ text: "abc", waiting: false, clickable: true });
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await fieldState(page, SHORT.name)).text).toBe("ab");
});

const annotations = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Api = { getPDFDoc(): { annots: unknown[] } };
    return (window as unknown as { Asc: { editor: Api } }).Asc.editor.getPDFDoc().annots.length;
  });
};

test("a copied shape lands on the page while a field is open", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  const tool = (name: string) =>
    page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true }).click();
  await tool("Rechteck");
  const from = await pagePoint(page, 450, 700);
  const to = await pagePoint(page, 550, 640);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => annotations(page)).toBe(1);
  await tool("Auswählen");
  await click(page, [500, 450]);
  await clickMark(page, [450, 670]);
  await copy(page, { text: "vorher" });
  await page.keyboard.press("Control+c");
  // Eine Form bringt kein Stück Text mit, nur die Fassung der Engine im HTML.
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.read())[0]?.types))
    .toEqual(["text/html"]);
  await openField(page, LINE);
  await page.keyboard.press("Control+v");
  await expect.poll(() => annotations(page)).toBe(2);
});

test("lines pasted into a note stay lines", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  const note = page.getByLabel("Notiz zur Seite");
  await copy(page, { text: "eins\r\nzwei", html: "<p>eins</p><p>zwei</p>" });
  await note.press("Control+v");
  await expect(note).toHaveValue("eins\nzwei");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await save(page);
  await page.reload();
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect
    .poll(() => page.getByRole("complementary").getByRole("article").textContent())
    .toContain("eins\nzwei");
});

test("a pasted empty line stays, and Strg+Z takes back the whole paste", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await pasteInto(page, LINES, { text: "eins\n\ndrei" });
  expect(linesOf((await fieldState(page, LINES.name)).text)).toEqual(["eins", "", "drei"]);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await fieldState(page, LINES.name)).text ?? "").toBe("");
});

test("the other person gets the lines too, and saves them", async ({ page, browser }, testInfo) => {
  await openFields(page, testInfo);
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await pasteInto(page, LINES, { text: "eins\r\nzwei\r\ndrei" });
  // Kommt Tab, während die Engine nach dem Einfügen auf die Sperre wartet, geht der Wert verloren (#335).
  await expect.poll(() => fieldState(page, LINES.name)).toMatchObject({ waiting: false, clickable: true });
  // Erst wer das Feld verlässt, gibt den Wert an die anderen weiter.
  await page.keyboard.press("Tab");
  await other.bringToFront();
  await expect
    .poll(
      async () => {
        await save(other);
        return (await stored(other)).lines;
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toEqual(["eins", "zwei", "drei"]);
  await openField(other, LINES);
  expect(linesOf((await fieldState(other, LINES.name)).text)).toEqual(["eins", "zwei", "drei"]);
});

/** Was im Textfeld auf der Seite steht (pdf/src/annotations/freeText.js). */
const textBox = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Annotation = {
      GetDocContent(): { SetApplyToAll(on: boolean): void; GetSelectedText(clear: boolean): string };
    };
    const { Asc } = window as unknown as {
      Asc: { editor: { getPDFDoc(): { mouseDownAnnot: Annotation | null } } };
    };
    const content = Asc.editor.getPDFDoc().mouseDownAnnot?.GetDocContent();
    content?.SetApplyToAll(true);
    const text = content?.GetSelectedText(false);
    content?.SetApplyToAll(false);
    return text?.trim();
  });
};

for (const [name, copied] of [
  ["plain text", { text: "eins\r\nzwei\r\ndrei" }],
  ["a web page", { text: "eins\nzwei\ndrei", html: "<p>eins</p><p>zwei</p><p>drei</p>" }],
] as const)
  test(`pasted lines from ${name} do not stick together in a text box`, async ({ page }, testInfo) => {
    await openFields(page, testInfo);
    await copy(page, copied);
    await page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Textfeld", exact: true })
      .click();
    await page.keyboard.type("null ", { delay: 30 });
    await page.keyboard.press("Control+v");
    await expect.poll(() => textBox(page)).toBe("null eins zwei drei");
  });
