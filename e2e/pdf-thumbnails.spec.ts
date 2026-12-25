import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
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
import { openField } from "./pdf-page";
import { test } from "./test";

/**
 * Entf löscht nur dann eine Seite, wenn man in der Vorschau arbeitet, und ein offenes Feld nimmt keine
 * Änderung an der Seite mit in seinen eigenen Verlauf (#470).
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");
const NAME = { name: "name", at: [240, 716] } as const;

const open = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await expect(position(page)).toHaveText("Seite 1 von 2");
  return () => errors.filter((line) => line.includes("[engine]"));
};

const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const position = (page: Page) => page.getByTestId("pdf-position");
const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });
const undo = (page: Page) => page.getByRole("button", { name: "Rückgängig", exact: true }).first();

/** Klickt die erste Seite in der Vorschau an. */
const clickThumbnail = async (page: Page) => {
  await page.getByTestId("engine-frame").click({ position: { x: 90, y: 100 } });
  await expect(engineInput(page)).toBeFocused();
};

const sign = async (page: Page) => {
  await tool(page, "Unterschreiben").click();
  const box = await page.getByTestId("signature-pad").boundingBox();
  if (!box) throw new Error("The signature pad is not visible.");
  await page.mouse.move(box.x + 40, box.y + 110);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 40, { steps: 6 });
  await page.mouse.move(box.x + 220, box.y + 100, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Einfügen", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Unterschreiben" })).toHaveCount(0);
};

const search = async (page: Page) => {
  await page.keyboard.press("Control+f");
  const bar = page.getByRole("search", { name: "Suchen und ersetzen" });
  await bar.getByLabel("Suchen", { exact: true }).fill("Name");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
};

const stored = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));

/** Art und Text der Anmerkungen auf der ersten Seite, ohne die Felder und die Fenster zu ihnen. */
const storedAnnotations = async (page: Page) => {
  const pdf = await stored(page);
  return (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .map((dict) => ({
      kind: dict.lookup(PDFName.of("Subtype"), PDFName).decodeText(),
      text: (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText(),
    }))
    .filter(({ kind }) => kind !== "Widget" && kind !== "Popup");
};

test("a click on a thumbnail takes over the open field, and typing goes nowhere", async ({
  page,
}, testInfo) => {
  const engineErrors = await open(page, testInfo);
  await openField(page, NAME);
  await page.keyboard.type("Anna", { delay: 60 });
  await clickThumbnail(page);
  await page.keyboard.type("xyz", { delay: 60 });
  await save(page);
  expect((await stored(page)).getForm().getTextField("name").getText()).toBe("Anna");
  expect(engineErrors()).toEqual([]);
});

test("a click on a thumbnail takes over the open text box, and typing goes nowhere", async ({
  page,
}, testInfo) => {
  const engineErrors = await open(page, testInfo);
  await tool(page, "Textfeld").click();
  await page.keyboard.type("Hallo", { delay: 60 });
  await clickThumbnail(page);
  await page.keyboard.type("xyz", { delay: 60 });
  await save(page);
  expect(await storedAnnotations(page)).toEqual([{ kind: "FreeText", text: "Hallo" }]);
  expect(engineErrors()).toEqual([]);
});

for (const { after, act } of [
  { after: "signing", act: sign },
  { after: "searching", act: search },
])
  test(`Delete keeps the page chosen in the thumbnails after ${after}`, async ({ page }, testInfo) => {
    const engineErrors = await open(page, testInfo);
    await clickThumbnail(page);
    await act(page);
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.press("Delete");
    await save(page);
    await expect(position(page)).toHaveText("Seite 1 von 2");
    expect((await stored(page)).getPageCount()).toBe(2);
    expect(engineErrors()).toEqual([]);
  });

test("Delete right after a click on a thumbnail deletes the page, also with a field open, and undo brings it back", async ({
  page,
}, testInfo) => {
  const engineErrors = await open(page, testInfo);
  await openField(page, NAME);
  await clickThumbnail(page);
  await page.keyboard.press("Delete");
  await expect(position(page)).toHaveText("Seite 1 von 1");
  await save(page);
  expect((await stored(page)).getPageCount()).toBe(1);

  await undo(page).click();
  await expect(position(page)).toHaveText("Seite 1 von 2");
  await save(page);
  expect((await stored(page)).getPageCount()).toBe(2);
  expect(engineErrors()).toEqual([]);
});

test("undo takes back what was done to the page while a field was open", async ({ page }, testInfo) => {
  const engineErrors = await open(page, testInfo);
  await openField(page, NAME);
  await sign(page);
  await openField(page, NAME);
  await tool(page, "Seite nach rechts drehen").click();
  await save(page);
  expect((await stored(page)).getPage(0).getRotation().angle).toBe(90);
  expect(await storedAnnotations(page)).toMatchObject([{ kind: "Ink" }]);

  await undo(page).click();
  await undo(page).click();
  await save(page);
  expect((await stored(page)).getPage(0).getRotation().angle).toBe(0);
  expect(await storedAnnotations(page)).toEqual([]);
  expect(engineErrors()).toEqual([]);
});

test("the other person sees a page deleted while a field was open", async ({ page, browser }, testInfo) => {
  const engineErrors = await open(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await openField(page, NAME);
  await tool(page, "Seite löschen").click();
  await expect(position(page)).toHaveText("Seite 1 von 1");
  await expect(position(ben.page)).toHaveText("Seite 1 von 1");
  expect([...engineErrors(), ...ben.errors.filter((line) => line.includes("[engine]"))]).toEqual([]);
});
