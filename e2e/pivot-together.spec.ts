import { expect, type Page } from "@playwright/test";
import { openAs, save } from "./app";
import { canUndo, slowLine } from "./comments-together";
import { formulaBar, goTo } from "./sheet";
import { addingTogether, addSheet, expectSheetsLocked, openAlone, saveEvery, tabs } from "./sheets-together";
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

/** Hält zurück, was das Relay dieser Person antwortet: nur die genannten Arten, in ihrer Reihenfolge. */
const lateAnswers = async (page: Page) => {
  const held: Array<() => void> = [];
  const line = { types: [] as string[] };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const relay = socket.connectToServer();
    socket.onMessage((message) => relay.send(message));
    relay.onMessage((message) => {
      const { type = "" } = JSON.parse(message.toString()) as { type?: string };
      if (line.types.includes(type)) held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  return {
    expectHeld: (count: number) => expect.poll(() => held.length).toBe(count),
    /** Stellt zu, was wartet, und hält ab jetzt diese Arten zurück. */
    hold: (...types: string[]) => {
      line.types = types;
      for (const deliver of held.splice(0)) deliver();
    },
  };
};

/**
 * Für die Tabelle fragt die Engine noch einmal, auf dem neuen Blatt (sdkjs cell/api.js _changePivotWithLockExt). Speichert
 * sie gerade, ginge das erst danach hinaus (common/docscoapi.js askLock), und da hält Ben schon die Blätter.
 */
test("a pivot table is complete although another person gets the sheets while the engine is saving", async ({
  page: anna,
  browser,
}, testInfo) => {
  const answers = await lateAnswers(anna);
  await openAlone(anna, testInfo, "umsatz.xlsx");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  // Bens Blatt bleibt ungespeichert, und er behält die Sperre.
  const line = await slowLine(ben, ["getLock", "isSaveLock", "unSaveLock", "unLockDocument"]);
  await ben.reload();
  await expect(tabs(ben)).toHaveCount(1);
  for (const page of [anna, ben]) await canUndo(page);

  await saveEvery(anna, 0);
  await goTo(anna, "H20");
  await anna.keyboard.type("Hallo");
  await anna.keyboard.press("Enter");
  await openPivot(anna);
  answers.hold("getLock", "saveLock");
  await create(anna).click();
  await answers.expectHeld(1);
  await expectSheetsLocked(ben);
  await addSheet(ben);
  await saveEvery(anna, 1);
  await answers.expectHeld(2);
  line.hold();
  answers.hold("unSaveLock");
  await expect(tabs(ben).filter({ hasText: "Tabelle1" })).toHaveCount(1);
  answers.hold();

  await expect(dialog(anna)).toHaveCount(0);
  await expect(anna.getByRole("complementary", { name: "Pivot-Tabelle" })).toBeVisible();
  line.release();
  for (const page of [anna, ben])
    await expect.poll(() => tabs(page).allTextContents()).toEqual(["Pivot1", "Umsatz", "Tabelle1"]);
  await pivots(ben).click();
  await goTo(ben, "A3");
  await expect(ben.getByRole("complementary", { name: "Pivot-Tabelle" })).toBeVisible();
});

test("the first value of a new pivot table has its name in German while another person is there", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openAlone(anna, testInfo, "umsatz.xlsx");
  await openAs(browser, anna.url(), testInfo);
  await canUndo(anna);
  // Bis zum Speichern hält die Engine die Sperre für das neue Blatt selbst und nimmt das Feld sofort auf.
  await saveEvery(anna, 0);
  await openPivot(anna);
  await create(anna).click();
  const panel = anna.getByRole("complementary", { name: "Pivot-Tabelle" });
  await panel.getByRole("region", { name: "Felder" }).getByRole("checkbox", { name: "Betrag" }).click();
  await expect(panel.getByRole("region", { name: "Werte" })).toContainText("Summe von Betrag");
});

/** Was jemand allein sperrt, bleibt über das Speichern hinaus gesperrt; das Relay muss es kennen (sdkjs cell/api.js). */
test("two people cannot write in the same cell next to a pivot table that one of them made alone", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openAlone(anna, testInfo, "umsatz.xlsx");
  await openPivot(anna);
  await create(anna).click();
  await expect(dialog(anna)).toHaveCount(0);
  await save(anna);
  await goTo(anna, "H20");
  await anna.keyboard.type("Anna");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await pivots(ben).click();
  await goTo(ben, "H20");
  await ben.keyboard.type("Ben");
  await ben.keyboard.press("Enter");
  await anna.bringToFront();
  await anna.keyboard.press("Enter");
  for (const page of [anna, ben]) {
    await expect(async () => {
      await goTo(page, "H19");
      await goTo(page, "H20");
      await expect(formulaBar(page)).toHaveValue("Anna", { timeout: 1_000 });
    }).toPass();
  }
});

test("a value put into a saved pivot table while another person is there is named in German at once", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openAlone(anna, testInfo, "umsatz.xlsx");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await openPivot(anna);
  await create(anna).click();
  await expect(pivots(ben)).toHaveText(["Pivot1"]);
  await canUndo(anna);
  const panel = anna.getByRole("complementary", { name: "Pivot-Tabelle" });
  await panel.getByRole("checkbox", { name: "Betrag" }).click();
  await expect(panel.getByRole("region", { name: "Werte" })).toContainText("Summe von Betrag");
  await pivots(ben).click();
  await goTo(ben, "A3");
  await expect(formulaBar(ben)).toHaveValue("Summe von Betrag");
});
