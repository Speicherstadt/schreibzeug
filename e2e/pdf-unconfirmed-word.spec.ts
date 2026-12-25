import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import { collectErrors, openAs, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { fieldState, openField, pagePoint } from "./pdf-page";
import { test } from "./test";

/**
 * Strg+S, während ein Wort noch unbestätigt (unterstrichen) ist, etwa mit einer Eingabemethode für
 * Japanisch (#339). `Input.imeSetComposition` stellt sie nach.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const openFormular = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Schreibt ein Wort, ohne es zu bestätigen; `confirm` tut es, wie die Eingabemethode es später täte. */
const compose = async (page: Page, word: string) => {
  const input = await page.context().newCDPSession(page);
  for (let end = 1; end <= word.length; end++)
    await input.send("Input.imeSetComposition", {
      text: word.slice(0, end),
      selectionStart: end,
      selectionEnd: end,
    });
  return { confirm: () => input.send("Input.insertText", { text: word }) };
};

const saveWithKeys = async (page: Page) => {
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
};

const stored = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));
const storedName = async (page: Page) => (await stored(page)).getForm().getTextField("name").getText();

test("saves an unconfirmed word in a form field, once, and one can write on there", async ({
  page,
}, testInfo) => {
  const engineErrors = await openFormular(page, testInfo);
  const name = await pagePoint(page, 240, 716);
  await page.mouse.click(name.x, name.y);
  await expect.poll(async () => (await fieldState(page, "name")).open).toBe(true);
  const word = await compose(page, "Anna");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna");
  await saveWithKeys(page);
  expect(await storedName(page)).toBe("Anna");

  await word.confirm();
  await page.mouse.click(name.x, name.y);
  await expect.poll(async () => (await fieldState(page, "name")).open).toBe(true);
  await page.keyboard.press("End");
  await page.keyboard.type("lena", { delay: 60 });
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Annalena");
  await saveWithKeys(page);
  expect(await storedName(page)).toBe("Annalena");
  expect(engineErrors()).toEqual([]);
});

test("saves an unconfirmed word in a text box on the page", async ({ page }, testInfo) => {
  const engineErrors = await openFormular(page, testInfo);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Textfeld", exact: true })
    .click();
  await page.keyboard.type("Hallo ", { delay: 60 });
  await compose(page, "Anna");
  await saveWithKeys(page);
  const pdf = await stored(page);
  const annotations = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
  const texts = annotations
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString).decodeText().trim());
  expect(texts).toEqual(["Hallo Anna"]);
  expect(engineErrors()).toEqual([]);
});

// Zu zweit schreibt die Engine das Wort auf einem anderen Weg ins Feld als allein.
for (const isConfirmed of [false, true])
  test(`with two people, ${isConfirmed ? "a confirmed" : "an unconfirmed"} word in a form field reaches the file and the other person`, async ({
    page,
    browser,
  }, testInfo) => {
    const engineErrors = await openFormular(page, testInfo);
    const ben = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await openField(page, { name: "name", at: [240, 716] });
    const word = await compose(page, "Anna");
    if (isConfirmed) await word.confirm();
    await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna");
    await saveWithKeys(page);
    expect(await storedName(page)).toBe("Anna");
    await expect.poll(async () => (await fieldState(ben.page, "name")).text).toBe("Anna");
    expect([...engineErrors(), ...ben.errors.filter((line) => line.includes("[engine]"))]).toEqual([]);
  });
