import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { pagePoint } from "./pdf-page";

/**
 * Das erste „ in einem Textdokument lässt die Engine Schriften nachladen (#534). Was man so lange tippt,
 * wartet (held-input.ts); scheitert das Laden, geht es ohne die Schrift weiter (engine-errors.ts).
 */

const FONTS = /\/fonts\//;
const TEXT = "Er sagt „Zitat“ und geht";

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page
    .locator("iframe")
    .first()
    .click({ position: { x: 640, y: 210 } });
};

const storedTexts = async (page: Page) => {
  await save(page);
  return paragraphTexts(await storedXml(page, openFileId(page)));
};

/** Ob die Engine gerade auf etwas wartet, etwa auf eine Schrift (common/apiBase.js `isLongAction`). */
const isBusy = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() =>
    (window as unknown as { editor: { isLongAction(): boolean } }).editor.isLongAction(),
  );
};

test("typing goes on while the engine loads a font", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.route(FONTS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.keyboard.type(TEXT, { delay: 80 });
  expect(await storedTexts(page)).toEqual([TEXT]);
});

test("typing goes on without a font that does not load", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.route(FONTS, (route) => route.abort());
  await page.keyboard.type(TEXT, { delay: 80 });
  expect(await storedTexts(page)).toEqual([TEXT]);
});

/** Wie breit die Engine jedes Zeichen des ersten Absatzes setzt (word/Editor/Run.js); nur für Tests. */
const letterWidths = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Item = { IsText(): boolean; GetWidth(): number };
    type Logic = { Content: { Content: { Content?: Item[] }[] }[] };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    const runs = editor.WordControl.m_oLogicDocument.Content[0]?.Content ?? [];
    return runs
      .flatMap((run) => run.Content ?? [])
      .filter((item) => item.IsText?.())
      .map((item) => item.GetWidth());
  });
};

// „WenQuanYi Zen Hei Mono“, bei uns auch SimSun und SimHei, ist die zweite Schrift in ihrer Datei (AllFonts.js).
for (const name of ["DejaVu Serif", "WenQuanYi Zen Hei Mono"])
  test(`text stays readable in ${name} when it does not load`, async ({ page }, testInfo) => {
    await openNew(page, testInfo);
    await page.keyboard.type("Hallo Welt");
    await page.keyboard.press("Control+a");
    await page.route(FONTS, (route) => route.abort());
    const font = page.getByRole("combobox", { name: "Schriftart" });
    await font.selectOption(name);
    await expect(font).toHaveValue(name);
    const widths = (await letterWidths(page)) ?? [];
    expect(widths).toHaveLength(9);
    // Sonst liegen die Buchstaben übereinander, auch im PDF: Das schmalste Zeichen hier, das l, misst fast 1 mm.
    expect(Math.min(...widths)).toBeGreaterThan(0.5);
  });

test("a PDF stays editable without a font that does not load", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await page.route(FONTS, (route) => route.abort());
  const field = await pagePoint(page, 240, 716);
  await page.mouse.click(field.x, field.y);
  await page.keyboard.type("Anna 日");
  // Wer das Feld vorher verlässt, verliert das Zeichen, das noch auf die Schrift wartet.
  await expect.poll(() => isBusy(page)).toBe(false);
  await page.mouse.click(field.x, field.y + 200);
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(form.getTextField("name").getText()).toBe("Anna 日");
});
