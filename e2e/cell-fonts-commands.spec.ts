import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/** Befehle der Oberfläche, während eine Schrift lädt: Sie kommen nach dem Getippten an die Reihe (#544). */

const openWith = async (page: Page, testInfo: TestInfo, cells: Record<string, string>) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  for (const [cell, text] of Object.entries(cells)) {
    await goTo(page, cell);
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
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

const expectCells = async (page: Page, cells: Record<string, string>) => {
  for (const [cell, text] of Object.entries(cells)) {
    await goTo(page, cell);
    await expect(formulaBar(page), cell).toHaveValue(text);
  }
};

for (const [item, cells] of [
  ["Zeile einfügen", { B2: "Ort 野ab", C2: "c2", B3: "", B4: "b3" }],
  ["Spalte einfügen", { B2: "", C2: "Ort 野ab", D2: "c2", C3: "b3" }],
  ["Zeile löschen", { B2: "Ort 野ab", C2: "c2", B3: "", C3: "c4" }],
  ["Spalte löschen", { B2: "c2", B3: "", B4: "c4" }],
] as const)
  test(`„${item}“ comes after what was typed before`, async ({ page }, testInfo) => {
    await openWith(page, testInfo, { C2: "c2", B3: "b3", C4: "c4" });
    const release = await holdFonts(page);
    await page.keyboard.type("Ort 野ab");
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Einfügen", exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    release();
    await expect(nameBox(page)).toHaveValue("B3");
    await expectCells(page, cells);
  });

test("redo comes after what was typed before", async ({ page }, testInfo) => {
  await openWith(page, testInfo, { D4: "vor" });
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await goTo(page, "B2");
  const release = await holdFonts(page);
  await page.keyboard.type("野ab");
  await page.getByRole("button", { name: "Wiederholen", exact: true }).click();
  release();
  // Die Zelle ist offen, und in ihr gibt es nichts zu wiederholen.
  await expect(formulaBar(page)).toHaveValue("野ab");
  await expect(nameBox(page)).toHaveValue("B2");
  await expectCells(page, { B2: "野ab", D4: "" });
});

test("a search comes after what was typed before and finds it", async ({ page }, testInfo) => {
  await openWith(page, testInfo, { D7: "vor" });
  const release = await holdFonts(page);
  await page.keyboard.type("Ort 野vor");
  await page.keyboard.press("Control+f");
  const field = page.getByRole("search").getByLabel("Suchen", { exact: true });
  await field.fill("vor");
  await field.press("Enter");
  release();
  await expect(page.getByTestId("search-result")).toHaveText(/ von 2$/);
  await expectCells(page, { B2: "Ort 野vor", D7: "vor" });
});
