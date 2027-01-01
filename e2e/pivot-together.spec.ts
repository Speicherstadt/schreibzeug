import { expect, type Page } from "@playwright/test";
import { openAs } from "./app";
import { goTo } from "./sheet";
import { addingTogether, openAlone, tabs } from "./sheets-together";
import { test } from "./test";

/**
 * Pivot-Tabellen zu zweit (#746): Die Engine fragt erst nach der Sperre für das neue Blatt und legt die Tabelle mit der
 * Antwort an; `asc_insertPivotNewWorksheet` kehrt vorher zurück (sdkjs cell/api.js).
 */

const dialog = (page: Page) => page.getByRole("dialog", { name: "Pivot-Tabelle einfügen" });
const create = (page: Page) => dialog(page).getByRole("button", { name: "Erstellen" });
const pivots = (page: Page) => tabs(page).filter({ hasText: "Pivot" });

const openPivot = async (page: Page) => {
  await goTo(page, "B3");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pivot-Tabelle …" }).click();
  await expect(dialog(page).getByLabel("Datenbereich mit Überschriften")).toHaveValue("Umsatz!$A$1:$D$7");
};

test("a pivot table made while another person is there appears for both and closes the dialog", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openAlone(anna, testInfo, "umsatz.xlsx");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await openPivot(anna);
  await create(anna).click();
  for (const page of [anna, ben]) await expect(pivots(page)).toHaveText(["Pivot1"]);
  await expect(dialog(anna)).toHaveCount(0);
  await expect(anna.getByRole("complementary", { name: "Pivot-Tabelle" })).toBeVisible();
});

test("a pivot table waits while another person's new sheet is being saved, and a second click makes no second one", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo, "umsatz.xlsx");
  await openPivot(ben);
  await create(ben).click();
  await expect(dialog(ben).getByRole("status")).toHaveText("Wartet auf andere …");
  await create(ben).click({ force: true });
  release();
  await expect(dialog(ben)).toHaveCount(0);
  for (const page of [anna, ben]) await expect(pivots(page)).toHaveText(["Pivot1"]);
});

test("when another person keeps the sheets locked, the dialog of the pivot table says so", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo, "umsatz.xlsx");
  const count = await tabs(anna).count();
  await openPivot(ben);
  await create(ben).click();
  await expect(dialog(ben).getByRole("alert")).toContainText("Keine Pivot-Tabelle erstellt");
  await dialog(ben).getByRole("button", { name: "Abbrechen" }).click();
  release();
  await expect(tabs(ben)).toHaveCount(count);
  await expect(pivots(ben)).toHaveCount(0);
});
