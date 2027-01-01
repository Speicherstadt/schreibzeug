import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { clickMark, fieldState, openField, pagePoint, typeIntoField } from "./pdf-page";

/**
 * Kopieren im PDF in jedem Browser (otherBrowserSpecs in playwright.config.ts). Firefox und WebKit kennen
 * die Rechte für die Zwischenablage nicht, und die Engine kopiert dort im `copy`-Ereignis
 * (common/clipboard_base.js Check_Copy_New). Die Zwischenablage füllt und liest hier deshalb nur, was
 * auch eine Person tun könnte. Was genau kopiert wird, prüft pdf-copy.spec.ts.
 */

/** Öffnet formular.pdf; in der Zwischenablage steht „vorher“. */
const openFormular = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const search = page.getByRole("searchbox");
  await search.fill("vorher");
  await search.press("ControlOrMeta+a");
  await search.press("ControlOrMeta+c");
  await search.fill("");
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return errors;
};

/** Drückt diese Tasten in einem eigenen Feld, in dem `text` steht und markiert ist; gibt zurück, was dann darin steht. */
const pressElsewhere = async (page: Page, keys: string, text = ""): Promise<string> => {
  await page.evaluate(() => {
    const field = Object.assign(document.createElement("textarea"), { id: "elsewhere" });
    field.style.cssText = "position:fixed;top:0;left:0;z-index:9999";
    document.body.append(field);
  });
  const field = page.locator("#elsewhere");
  await field.fill(text);
  await field.selectText();
  await page.keyboard.press(keys);
  const after = await field.inputValue();
  await field.evaluate((element) => element.remove());
  return after;
};

/** Der Text in der Zwischenablage. */
const pasted = (page: Page) => pressElsewhere(page, "ControlOrMeta+v");
const copyFromElsewhere = (page: Page, text: string) => pressElsewhere(page, "ControlOrMeta+c", text);

const storedPdf = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));

const storedName = async (page: Page) => (await storedPdf(page)).getForm().getTextField("name").getText();

const storedNotes = async (page: Page) => {
  const pdf = await storedPdf(page);
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents")))
    .flatMap((contents) => (contents instanceof PDFString ? [contents.decodeText()] : []));
};

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

/** „Anna Berger“ steht im Feld „name“, „Berger“ ist markiert. */
const markInName = async (page: Page) => {
  await openField(page, { name: "name", at: [240, 716] });
  await typeIntoField(page, "name", "Anna Berger");
  for (const _ of "Berger") await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await fieldState(page, "name")).selected.trim()).toBe("Berger");
};

test("Strg+C in a form field copies, and what is typed next is saved", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInName(page);
  await page.keyboard.press("ControlOrMeta+c");
  // Beim Kopieren im Ereignis gibt die Engine den Fokus für einen Augenblick ab (CommonDiv_End).
  await expect.poll(async () => (await fieldState(page, "name")).focused).toBe(true);
  await page.keyboard.press("End");
  await typeIntoField(page, "name", " Test", "Anna Berger");
  await save(page);
  expect(await storedName(page)).toBe("Anna Berger Test");
  expect(await pasted(page)).toBe("Berger");
});

test("Strg+X in a form field cuts into the clipboard", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInName(page);
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna ");
  await save(page);
  expect(await storedName(page)).toBe("Anna ");
  expect(await pasted(page)).toBe("Berger");
});

test("lines pasted into a form field do not stick together", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await copyFromElsewhere(page, "eins\nzwei\ndrei");
  await openField(page, { name: "name", at: [240, 716] });
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("eins zwei drei");
  await save(page);
  expect(await storedName(page)).toBe("eins zwei drei");
});

test("a note written after Strg+C on a highlight is saved", async ({ page }, testInfo) => {
  const errors = await openFormular(page, testInfo);
  await tool(page, "Text hervorheben").click();
  const from = await pagePoint(page, 70, 766);
  const to = await pagePoint(page, 230, 766);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await save(page);
  // Frisch geöffnet: Eine Änderung aus derselben Sitzung würde die Notiz mitspeichern.
  await page.reload();
  await expectEditorReady(page, errors);
  await clickMark(page, [150, 766]);
  await page.keyboard.press("ControlOrMeta+c");
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill("Danach");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(page.getByRole("article").getByText("Danach")).toBeVisible();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(() => storedNotes(page)).toContain("Danach");
});
