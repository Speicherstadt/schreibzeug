import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { engineFrame } from "./engine-failure";
import { formulaBar, goTo } from "./sheet";

const umsatz = join(import.meta.dirname, "../test-files/umsatz.xlsx");

/** umsatz.xlsx open, a pivot table of its invoices made from "Einfügen" on a new sheet. */
const insertPivot = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, umsatz, "umsatz.xlsx");
  await openDocument(page, "umsatz.xlsx", errors);
  await goTo(page, "B3");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pivot-Tabelle …" }).click();
  const dialog = page.getByRole("dialog", { name: "Pivot-Tabelle einfügen" });
  await expect(dialog.getByLabel("Datenbereich mit Überschriften")).toHaveValue("Umsatz!$A$1:$D$7");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expect(page.getByRole("tab", { name: "Pivot1" })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Pivot-Tabelle" });
  await expect(panel).toBeVisible();
  return { fileId: openFileId(page), panel, errors };
};

const pivotParts = async (page: Page, fileId: string) => {
  const files = unzipSync(await storedDocx(page, fileId));
  const part = (pattern: RegExp) =>
    Object.entries(files)
      .filter(([name]) => pattern.test(name))
      .map(([, bytes]) => strFromU8(bytes))
      .join("");
  return { table: part(/^xl\/pivotTables\/pivotTable\d+\.xml$/), strings: part(/^xl\/sharedStrings\.xml$/) };
};

test("makes a pivot table of the invoices and arranges its fields", async ({ page }, testInfo) => {
  const { fileId, panel, errors } = await insertPivot(page, testInfo);
  const fields = panel.getByRole("region", { name: "Felder" });
  // Text goes to the rows, numbers to the values, as in Excel.
  await fields.getByRole("checkbox", { name: "Kunde" }).check();
  await fields.getByRole("checkbox", { name: "Betrag" }).check();
  await fields.getByRole("checkbox", { name: "Monat" }).check();
  await expect(panel.getByRole("region", { name: "Werte" })).toContainText("Summe von Betrag");
  await panel.getByLabel("Monat verschieben").selectOption("columns");
  await expect(panel.getByRole("region", { name: "Spalten" })).toContainText("Monat");
  await panel.getByLabel("Berechnung für Summe von Betrag").selectOption("count");
  await expect(panel.getByRole("region", { name: "Werte" })).toContainText("Anzahl von Betrag");
  await save(page);

  const { table, strings } = await pivotParts(page, fileId);
  expect(table).toMatch(/<rowFields count="1"><field x="1"\/><\/rowFields>/);
  expect(table).toMatch(/<colFields count="1"><field x="0"\/><\/colFields>/);
  expect(table).toMatch(/<dataField name="Anzahl von Betrag" fld="3" subtotal="count"/);
  expect(strings).toContain("Gesamtergebnis");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);

  // Opened again, the table is still one: its fields show beside it.
  await page.reload();
  await expect(page.getByRole("tab", { name: "Pivot1" })).toBeVisible({ timeout: 30_000 });
  await goTo(page, "A5");
  await expect(page.getByRole("complementary", { name: "Pivot-Tabelle" })).toContainText("Anzahl von Betrag");
});

test("refreshes the pivot table after its data changed", async ({ page }, testInfo) => {
  const { fileId, panel } = await insertPivot(page, testInfo);
  const fields = panel.getByRole("region", { name: "Felder" });
  await fields.getByRole("checkbox", { name: "Kunde" }).check();
  await fields.getByRole("checkbox", { name: "Betrag" }).check();
  // Kunde in A4:A5 (Geißer, Roth), the sums beside them; the grand total below.
  await goTo(page, "B6");
  await expect(formulaBar(page)).toHaveValue("4150");

  await page.getByRole("tab", { name: "Umsatz" }).click();
  await goTo(page, "D2");
  await page.keyboard.type("1450");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Pivot1" }).click();
  await goTo(page, "B6");
  await expect(formulaBar(page)).toHaveValue("4150");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Daten", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pivot-Tabelle aktualisieren" }).click();
  await goTo(page, "B6");
  await expect(formulaBar(page)).toHaveValue("5150");
  await save(page);
  expect((await pivotParts(page, fileId)).table).toContain("Summe von Betrag");
});

type Value = { asc_set(api: object, pivot: object, index: number, change: object): void };
type EngineWindow = {
  Asc: {
    editor: { asc_getCellInfo(): { asc_getPivotTableInfo(): { asc_getDataFields(): Value[] } } };
    CT_DataField: new () => { asc_setName(name: string): void };
  };
};

test("a new value is named in one step, and a name of its own stays", async ({ page }, testInfo) => {
  const { panel } = await insertPivot(page, testInfo);
  const fields = panel.getByRole("region", { name: "Felder" });
  const values = panel.getByRole("region", { name: "Werte" });
  await fields.getByRole("checkbox", { name: "Betrag" }).check();
  await expect(values).toContainText("Summe von Betrag");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(values).toContainText("Leer");

  // So kann ein Wert aus Excel heißen; im Editor lässt er sich nicht umbenennen.
  await fields.getByRole("checkbox", { name: "Betrag" }).check();
  await (await engineFrame(page)).evaluate(() => {
    const { Asc } = window as unknown as EngineWindow;
    const pivot = Asc.editor.asc_getCellInfo().asc_getPivotTableInfo();
    const change = new Asc.CT_DataField();
    change.asc_setName("Umsatz gesamt");
    pivot.asc_getDataFields()[0]?.asc_set(Asc.editor, pivot, 0, change);
  });
  await fields.getByRole("checkbox", { name: "Kunde" }).check();
  await expect(panel.getByRole("region", { name: "Zeilen" })).toContainText("Kunde");
  await expect(values).toContainText("Umsatz gesamt");
});

test("goes on after refreshing took the only value, because its heading has changed", async ({
  page,
}, testInfo) => {
  const { panel, errors } = await insertPivot(page, testInfo);
  const fields = panel.getByRole("region", { name: "Felder" });
  const values = panel.getByRole("region", { name: "Werte" });
  await fields.getByRole("checkbox", { name: "Betrag" }).check();
  await expect(values).toContainText("Summe von Betrag");
  await page.getByRole("tab", { name: "Umsatz" }).click();
  await goTo(page, "D1");
  await page.keyboard.type("Netto");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Pivot1" }).click();
  await panel.getByRole("button", { name: "Pivot-Tabelle aktualisieren" }).click();
  await expect(values).toContainText("Leer");
  await fields.getByRole("checkbox", { name: "Netto" }).check();
  await expect(values).toContainText("Summe von Netto");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
