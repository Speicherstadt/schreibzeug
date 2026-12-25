import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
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
import { click, type Field, fieldState, openField, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Ein Wort der Eingabemethode in Formularfeldern, die mehr verlangen als ein leeres einzeiliges Feld:
 * schon ein Wert darin, eine Höchstlänge, eine abgebrochene Eingabe. Es gilt dasselbe wie beim Tippen.
 */

const PRESET: Field = { name: "preset", at: [240, 780] };
const LIMIT: Field = { name: "limit", at: [240, 740] };
const OUTSIDE = [500, 500] as const;

const openForm = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const box = { x: 150, width: 200, height: 20 };
  const preset = pdf.getForm().createTextField(PRESET.name);
  preset.setText("Alt");
  preset.addToPage(sheet, { ...box, y: 770 });
  const limit = pdf.getForm().createTextField(LIMIT.name);
  limit.setMaxLength(5);
  limit.addToPage(sheet, { ...box, y: 730 });
  const path = testInfo.outputPath("felder.pdf");
  await writeFile(path, await pdf.save());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "felder.pdf");
  await openDocument(page, "felder.pdf", collectErrors(page));
};

const openWithTwo = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  await openForm(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return ben;
};

/** Schreibt ein Wort unbestätigt und bestätigt es oder bricht ab, wie eine Eingabemethode. */
const compose = async (
  page: Page,
  word: string,
  end: "confirm" | "cancel",
  meanwhile: () => Promise<void> = async () => {},
) => {
  const input = await page.context().newCDPSession(page);
  for (let length = 1; length <= word.length; length++)
    await input.send("Input.imeSetComposition", {
      text: word.slice(0, length),
      selectionStart: length,
      selectionEnd: length,
    });
  await meanwhile();
  if (end === "confirm") await input.send("Input.insertText", { text: word });
  else await input.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
};

const leave = async (page: Page, { name }: Field) => {
  await click(page, OUTSIDE);
  await expect.poll(async () => (await fieldState(page, name)).open).toBe(false);
};

const storedText = async (page: Page, { name }: Field) => {
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf.getForm().getTextField(name).getText();
};

test("with two people, a composed word that replaces the selected value is there once", async ({
  page,
  browser,
}, testInfo) => {
  await openWithTwo(page, browser, testInfo);
  await openField(page, PRESET);
  await page.keyboard.press("Control+a");
  await compose(page, "Neu", "confirm");
  await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toBe("Neu");
  await leave(page, PRESET);
  await openField(page, PRESET);
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toContain("!");
  await leave(page, PRESET);
  expect(await storedText(page, PRESET)).toBe("Neu!");
});

test("with two people, a composed word is not longer than the field allows", async ({
  page,
  browser,
}, testInfo) => {
  await openWithTwo(page, browser, testInfo);
  await openField(page, LIMIT);
  await compose(page, "Annalena", "confirm");
  await expect.poll(async () => (await fieldState(page, LIMIT.name)).text).toBeTruthy();
  await leave(page, LIMIT);
  expect((await storedText(page, LIMIT))?.length ?? 0).toBeLessThanOrEqual(5);
});

test("with two people, a cancelled word leaves the selected value in the file", async ({
  page,
  browser,
}, testInfo) => {
  await openWithTwo(page, browser, testInfo);
  await openField(page, PRESET);
  await page.keyboard.press("Control+a");
  await compose(page, "Neu", "cancel");
  await leave(page, PRESET);
  expect(await storedText(page, PRESET)).toBe("Alt");
});

for (const { end, text } of [
  { end: "confirm", text: "AltNeu" },
  { end: "cancel", text: "Benjamin" },
] as const)
  test(`someone else's value does not get into a word being composed (${end})`, async ({
    page,
    browser,
  }, testInfo) => {
    const ben = await openWithTwo(page, browser, testInfo);
    await openField(page, PRESET);
    await page.keyboard.press("End");
    await compose(page, "Neu", end, async () => {
      await openField(ben.page, PRESET);
      await ben.page.keyboard.press("Control+a");
      await typeIntoField(ben.page, PRESET.name, "Benjamin");
      await click(ben.page, OUTSIDE);
      await save(ben.page);
      await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toBe("AltNeu");
    });
    await leave(page, PRESET);
    for (const who of [page, ben.page]) await expect.poll(() => textIn(who, PRESET)).toBe(text);
    expect(await storedText(page, PRESET)).toBe(text);
  });

test("a cancelled word is no change to save", async ({ page }, testInfo) => {
  await openForm(page, testInfo);
  await openField(page, PRESET);
  await compose(page, "Neu", "cancel");
  await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toBe("Alt");
  await leave(page, PRESET);
  // Sofort lesen statt warten: Später hätte das automatische Speichern die Anzeige schon zurückgesetzt.
  await page.waitForTimeout(500);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false", { timeout: 1 });
});

/** Nach dem „Rückgängig“ zu einer Notiz bleibt das Feld offen, die Engine schreibt aber in den Verlauf des Dokuments. */
const undoBehind = async (page: Page, field: Field) => {
  const card = page.getByRole("complementary").getByRole("article");
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Stimmt der Ort?");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await openField(page, field);
  await card.getByRole("button", { name: "Kommentar löschen", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expect(card).toHaveCount(1);
  expect((await fieldState(page, field.name)).open).toBe(true);
};

test("a composed word reaches the file after undoing a note's deletion while the field is open", async ({
  page,
}, testInfo) => {
  await openForm(page, testInfo);
  await undoBehind(page, LIMIT);
  await compose(page, "Anna", "confirm");
  await expect.poll(async () => (await fieldState(page, LIMIT.name)).text).toBe("Anna");
  await leave(page, LIMIT);
  expect(await storedText(page, LIMIT)).toBe("Anna");
});

test("a composed word that replaces the value is there once when someone joins after such an undo", async ({
  page,
  browser,
}, testInfo) => {
  await openForm(page, testInfo);
  await undoBehind(page, PRESET);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
  expect((await fieldState(page, PRESET.name)).open).toBe(true);
  await page.keyboard.press("Control+a");
  await compose(page, "Neu", "confirm");
  await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toBe("Neu");
  await leave(page, PRESET);
  await openField(page, PRESET);
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(async () => (await fieldState(page, PRESET.name)).text).toContain("!");
  await leave(page, PRESET);
  expect(await storedText(page, PRESET)).toBe("Neu!");
  // Nur im offenen Feld liest `fieldState` hier den Text.
  await ben.page.bringToFront();
  await openField(ben.page, PRESET);
  await expect.poll(async () => (await fieldState(ben.page, PRESET.name)).text).toBe("Neu!");
});
