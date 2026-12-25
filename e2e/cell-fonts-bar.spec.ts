import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/** Klicks zwischen Blatt und Formelleiste, während eine Schrift lädt (#544). */

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
};

/** Hält ab jetzt jede Schriftdatei an, bis das Ergebnis sie freigibt. */
const holdFonts = async (page: Page): Promise<() => void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(/\/fonts\/\d+/, async (route) => {
    await promise;
    await route.continue();
  });
  return resolve;
};

const clickSheet = (page: Page) => page.getByTestId("engine-frame").click({ position: { x: 600, y: 400 } });

test("a click into the formula bar after Enter adds to the next cell instead of replacing it", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await goTo(page, "B3");
  await page.keyboard.type("alt");
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await page.keyboard.press("Enter");
  await formulaBar(page).click();
  await page.keyboard.type(" neu");
  release();
  await expect(nameBox(page)).toHaveValue("B3");
  // Die Eingabe geht in der Leiste weiter wie nach jedem Klick dorthin.
  await expect(formulaBar(page)).toHaveValue("alt neu");
  await page.keyboard.type("er");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("alt neuer");
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue("野ab");
});

test("a formula in the bar goes on after a click on a cell", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await clickSheet(page);
  const reference = await nameBox(page).inputValue();
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type('="野"&');
  await clickSheet(page);
  await page.keyboard.type('&"x"');
  release();
  await expect(formulaBar(page)).toHaveValue(`="野"&${reference}&"x"`);
  await page.keyboard.type('&"y"');
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue(`="野"&${reference}&"x"&"y"`);
});

test("text without a key of its own gets into the cell clicked after the formula bar", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await clickSheet(page);
  const clicked = await nameBox(page).inputValue();
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野");
  await clickSheet(page);
  await page.keyboard.insertText("dort");
  release();
  await expect(nameBox(page)).toHaveValue(clicked);
  await page.keyboard.press("Enter");
  await goTo(page, clicked);
  await expect(formulaBar(page)).toHaveValue("dort");
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue("Ort 野");
});

/** In B3 steht `text`; 野ab und Enter für B2 warten auf die Schrift, und der Cursor steht noch dort. */
const waitAbove = async (page: Page, testInfo: TestInfo, text: string) => {
  await openNew(page, testInfo);
  await goTo(page, "B3");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await page.keyboard.press("Enter");
  return release;
};

test("Backspace and an arrow after a click into the formula bar do not cost what is typed next", async ({
  page,
}, testInfo) => {
  const release = await waitAbove(page, testInfo, "alt");
  await formulaBar(page).click();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("x");
  release();
  await expect(formulaBar(page)).toHaveValue("axl");
  await page.keyboard.type("y");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("axyl");
});

test("a formula in the bar goes on after a mistake was corrected behind a clicked cell", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await clickSheet(page);
  const reference = await nameBox(page).inputValue();
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type('="野"&');
  await clickSheet(page);
  await page.keyboard.type('&"xy');
  await page.keyboard.press("Backspace");
  await page.keyboard.type('z"');
  release();
  await expect(formulaBar(page)).toHaveValue(`="野"&${reference}&"xz"`);
});

test("typing in the formula bar goes on behind an emoji that waited", async ({ page }, testInfo) => {
  const release = await waitAbove(page, testInfo, "alt");
  await formulaBar(page).click();
  // So schreibt die Emoji-Auswahl: Text ohne `keydown`.
  await page.keyboard.insertText("😀");
  await page.keyboard.type("ab");
  release();
  await expect(formulaBar(page)).toHaveValue("alt😀ab");
  await page.keyboard.type("cd");
  await expect(formulaBar(page)).toHaveValue("alt😀abcd");
});

test("a click into the formula bar takes the typing out of the name box", async ({ page }, testInfo) => {
  const release = await waitAbove(page, testInfo, "alt");
  await nameBox(page).click();
  await formulaBar(page).click();
  await page.keyboard.type(" neu");
  release();
  await expect(formulaBar(page)).toHaveValue("alt neu");
  await page.keyboard.type("er");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("alt neuer");
});

test("a click into the formula bar that waited does not take the focus from the name box", async ({
  page,
}, testInfo) => {
  const release = await waitAbove(page, testInfo, "alt");
  await formulaBar(page).click();
  await page.keyboard.type(" neu");
  await nameBox(page).click();
  release();
  await expect(formulaBar(page)).toHaveValue("alt neu");
  await expect(nameBox(page)).toBeFocused();
  await nameBox(page).fill("D5");
  await nameBox(page).press("Enter");
  await expect(nameBox(page)).toHaveValue("D5");
  await page.keyboard.type("dort");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("alt neu");
  await goTo(page, "D5");
  await expect(formulaBar(page)).toHaveValue("dort");
});

test("a click into the formula bar that waited does not take the focus from the toolbar", async ({
  page,
}, testInfo) => {
  const release = await waitAbove(page, testInfo, "alt");
  const fonts = page.getByRole("combobox", { name: "Schriftart" });
  await formulaBar(page).click();
  await page.keyboard.type(" neu");
  await fonts.focus();
  release();
  await expect(formulaBar(page)).toHaveValue("alt neu");
  await expect(fonts).toBeFocused();
  // Zurück in der Leiste geht dieselbe Eingabe weiter.
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type("er");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("alt neuer");
});

test("typing before the end of the formula bar goes on there behind an emoji", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await goTo(page, "B2");
  await formulaBar(page).click();
  // So schreibt die Emoji-Auswahl: Text ohne `keydown`.
  await page.keyboard.insertText("😀ab");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("xy", { delay: 50 });
  await expect(formulaBar(page)).toHaveValue("😀axyb");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B3");
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue("😀axyb");
});

test("behind an emoji the formula bar keeps what is typed and corrected while a font loads", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const contents = { B3: "😀alt", C3: "😀125" };
  for (const [cell, text] of Object.entries(contents)) {
    await goTo(page, cell);
    await page.keyboard.insertText(text);
    await page.keyboard.press("Enter");
  }
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await page.keyboard.type("野");
  await page.keyboard.press("Enter");
  await formulaBar(page).click();
  await page.keyboard.type(" neu");
  await page.keyboard.press("Tab");
  await formulaBar(page).click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  release();
  await expect(nameBox(page)).toHaveValue("C3");
  await expect(formulaBar(page)).toHaveValue("😀15");
  // Ab hier schreibt der Browser, an der Stelle, die ihm die Engine gesetzt hat.
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await goTo(page, "C3");
  await expect(formulaBar(page)).toHaveValue("😀135");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("😀alt neu");
});

test("a click on a cell puts its reference behind an emoji in the formula", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await clickSheet(page);
  const reference = await nameBox(page).inputValue();
  await goTo(page, "B2");
  await formulaBar(page).click();
  await page.keyboard.insertText('="😀"&');
  await clickSheet(page);
  await expect(formulaBar(page)).toHaveValue(`="😀"&${reference}`);
  await page.keyboard.type('&"z"');
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B3");
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue(`="😀"&${reference}&"z"`);
});
