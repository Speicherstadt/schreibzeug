import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/**
 * Zellbezug und Formelleiste, während eine Schrift lädt (#544): Beide sind Felder des Browsers im Rahmen der
 * Engine. Wer sie mit Maus oder Eingabemethode benutzt, geht einen anderen Weg als mit Tasten im Blatt
 * (cell-fonts.spec.ts).
 */

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  await goTo(page, "B2");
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

/** Was in der Zelle steht, abgelesen in der Formelleiste. */
const expectCells = async (page: Page, cells: Record<string, string>) => {
  for (const [cell, text] of Object.entries(cells)) {
    await goTo(page, cell);
    await expect(formulaBar(page), cell).toHaveValue(text);
  }
};

/** Markiert mit der Maus, was im Zellbezug steht, und springt zu einer Zelle. */
const jumpWithMouse = async (page: Page, reference: string) => {
  await nameBox(page).click({ clickCount: 3 });
  await page.keyboard.type(reference);
  await page.keyboard.press("Enter");
};

test("a reference typed after a click into the name box does not get into a cell", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await jumpWithMouse(page, "D5");
  await page.keyboard.type("dort");
  await page.keyboard.press("Enter");
  release();
  await expect(nameBox(page)).toHaveValue("D6");
  await expectCells(page, { B2: "野ab", B3: "", D5: "dort" });
});

test("what was typed gets into its cell while the name box has the focus", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await page.keyboard.press("Enter");
  await nameBox(page).focus();
  release();
  // Die Auswahl ist erst dann eine Zelle weiter, wenn das Enter angekommen ist.
  await expect(nameBox(page)).toBeFocused();
  await expectCells(page, { B2: "野ab", B3: "" });
});

test("what is typed after a click into the name box and then on a cell gets into that cell", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const clickCell = () => page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
  // Welche Zelle dort steht, sagt derselbe Klick, solange nichts lädt.
  await clickCell();
  await expect(nameBox(page)).not.toHaveValue("B2");
  const cell = await nameBox(page).inputValue();
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await nameBox(page).click();
  await clickCell();
  await page.keyboard.type("dort");
  await page.keyboard.press("Tab");
  release();
  await expectCells(page, { B2: "野ab", [cell]: "dort" });
});

test("the entry in the formula bar goes on after a click on the sheet tab", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野");
  await page.getByRole("tab").first().click();
  await expect(formulaBar(page)).toBeFocused();
  await page.keyboard.type(" neu");
  await page.keyboard.press("Enter");
  release();
  await expect(nameBox(page)).toHaveValue("B3");
  await expectCells(page, { B2: "Ort 野 neu" });
});

test("a click into the formula bar that is loading leaves its entry alone", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("abc 野");
  await formulaBar(page).click({ position: { x: 300, y: 10 } });
  await page.keyboard.type(" neu");
  await page.keyboard.press("Enter");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  release();
  await expect(nameBox(page)).toHaveValue("B4");
  await expectCells(page, { B2: "abc 野 neu", B3: "unten" });
});

test("text without a key of its own after Enter in the formula bar gets into the next cell", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野");
  await page.keyboard.press("Enter");
  // So schreiben Eingabemethoden, Emoji-Auswahl und Bildschirmtastaturen: Text ohne `keydown`.
  await page.keyboard.insertText("ع");
  await page.keyboard.type(" b");
  await page.keyboard.press("Enter");
  release();
  await expect(nameBox(page)).toHaveValue("B4");
  await expectCells(page, { B2: "Ort 野", B3: "ع b" });
});

test("an Enter that only confirms a word does not end the entry in the formula bar", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("野");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
  // UI Events, „keydown“ während einer Komposition: `isComposing` und der Tastencode 229.
  await cdp.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 229,
  });
  await cdp.send("Input.insertText", { text: "日" });
  await page.keyboard.type("x");
  await page.keyboard.press("Enter");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  release();
  await expect(nameBox(page)).toHaveValue("B4");
  await expectCells(page, { B2: "野日x", B3: "unten" });
});

test("the formula bar still takes text after a font was chosen while another one loads", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  const release = await holdFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野");
  await page.getByRole("combobox", { name: "Schriftart" }).selectOption("DejaVu Serif");
  release();
  await formulaBar(page).focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" neu");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B3");
  await expectCells(page, { B2: "Ort 野 neu" });
});
