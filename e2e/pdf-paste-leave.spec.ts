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
import { copyElsewhere, pdfTool } from "./clipboard";
import { click, type Field, fieldState, openField, pagePoint, textIn } from "./pdf-page";
import { test } from "./test";
import { twoFields } from "./text-box-form";

/**
 * Einfügen und das Feld verlassen, während die Schrift noch lädt (#631): Der Text steht im Feld, in das er eingefügt
 * wurde (packages/editor-core/src/pdf-paste.ts).
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const A: Field = { name: "eins", at: [270, 773] };
const B: Field = { name: "zwei", at: [270, 723] };
const EMPTY = [560, 690] as const;

const open = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, await twoFields(testInfo, A.name, B.name), "felder.pdf");
  const errors = collectErrors(page);
  await openDocument(page, "felder.pdf", errors);
  await copyElsewhere(page, "日本");
  return () => errors.filter((it) => it.includes("[engine]"));
};

/** Fügt ein; die Schrift dazu kommt nach `delay` ms, ohne Angabe nie. */
const pasteWithSlowFont = async (page: Page, delay?: number) => {
  await page.route(/fonts/, async (route) => {
    if (delay === undefined) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route.continue();
  });
  const font = page.waitForRequest(/fonts/);
  await page.keyboard.press("Control+v");
  await font;
};

/** Klickt sofort, ohne zu warten, bis die Engine Klicks annimmt. */
const clickNow = async (page: Page, [x, y]: readonly [number, number]) => {
  const at = await pagePoint(page, x, y);
  await page.mouse.click(at.x, at.y);
};

const stored = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const annotations = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
  return {
    a: pdf.getForm().getTextField(A.name).getText(),
    b: pdf.getForm().getTextField(B.name).getText(),
    boxes: annotations
      .map((ref) => pdf.context.lookup(ref, PDFDict))
      .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
      .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText()),
  };
};

const withBen = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return ben.page;
};

for (const together of [false, true])
  test(`text pasted before a click into the next field stays in its own, ${together ? "with two people" : "alone"}`, async ({
    page,
    browser,
  }, testInfo) => {
    const errors = await open(page, testInfo);
    const ben = together ? await withBen(page, browser, testInfo) : page;
    await openField(page, A);
    await page.keyboard.type("Ort ");
    await expect.poll(() => textIn(page, A)).toBe("Ort ");
    await pasteWithSlowFont(page, 1_500);
    await clickNow(page, B.at);
    await expect.poll(() => textIn(page, A)).toBe("Ort 日本");
    await expect.poll(() => fieldState(page, B.name)).toMatchObject({ open: true, clickable: true });
    await page.keyboard.type("Kiel");
    await expect.poll(() => textIn(page, B)).toBe("Kiel");
    await click(page, EMPTY);
    await expect.poll(() => textIn(ben, A)).toBe("Ort 日本");
    await expect.poll(() => textIn(ben, B)).toBe("Kiel");
    await save(page);
    expect(await stored(page)).toMatchObject({ a: "Ort 日本", b: "Kiel" });
    expect(errors()).toEqual([]);
  });

test("undo takes back pasted text whose field was left while its font loaded", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await openField(page, A);
  await pasteWithSlowFont(page, 1_500);
  await clickNow(page, EMPTY);
  await expect.poll(() => textIn(page, A)).toBe("日本");
  await expect.poll(async () => (await fieldState(page, A.name)).open).toBe(false);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expect.poll(() => textIn(page, A)).toBe("");
});

test("pasted text stays in the form field when a text box is added, and in the text box when a field is clicked", async ({
  page,
}, testInfo) => {
  const errors = await open(page, testInfo);
  await openField(page, A);
  await pasteWithSlowFont(page, 1_500);
  await pdfTool(page, "Textfeld").click();
  await expect.poll(() => textIn(page, A)).toBe("日本");
  await expect.poll(async () => (await fieldState(page, A.name)).open).toBe(false);
  await page.waitForTimeout(2_000);
  await page.keyboard.type("Ort ", { delay: 60 });
  await copyElsewhere(page, "안녕");
  await page.getByTestId("engine-frame").contentFrame().locator("#area_id").focus();
  const font = page.waitForRequest(/fonts/);
  await page.keyboard.press("Control+v");
  await font;
  await clickNow(page, B.at);
  await expect.poll(async () => (await fieldState(page, B.name)).open).toBe(true);
  await page.waitForTimeout(2_000);
  await click(page, EMPTY);
  await save(page);
  expect(await stored(page)).toEqual({ a: "日本", b: undefined, boxes: ["Ort 안녕"] });
  expect(errors()).toEqual([]);
});

test("the PDF stays usable and keeps the text when the font never arrives", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await openField(page, A);
  await pasteWithSlowFont(page);
  await clickNow(page, B.at);
  await expect.poll(async () => (await fieldState(page, B.name)).open, { timeout: 15_000 }).toBe(true);
  expect(await textIn(page, A)).toBe("日本");
  expect((await textIn(page, B)) ?? "").toBe("");
});
