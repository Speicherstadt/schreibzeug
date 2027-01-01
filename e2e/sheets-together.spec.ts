import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, openAs, openDocument, openOwnFolder, upload } from "./app";
import { canUndo, slowLine } from "./comments-together";
import { engineFrame } from "./engine-failure";
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

/**
 * Blätter zu zweit (#723). Solange Anna ein neues Blatt noch nicht gespeichert hat, hält sie eine Sperre vom Typ
 * „Blatt“, und die Engine lehnt bei Ben jede weitere ab, auch für andere Blätter (sdkjs
 * cell/model/CollaborativeEditing.js getLockIntersection). Was er dann tut, soll trotzdem bei beiden ankommen.
 */

const tabs = (page: Page) => page.getByRole("tab");
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name des Blatts" });

const addSheet = (page: Page) => page.getByRole("button", { name: "Blatt hinzufügen" }).click();

const renameShown = async (page: Page, name: string) => {
  await page.getByRole("tab", { selected: true }).dblclick();
  await nameField(page).fill(name);
  await page.keyboard.press("Enter");
};

const deleteShown = async (page: Page) => {
  await page.getByRole("button", { name: "Blatt bearbeiten" }).click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
};

/** Bis die Engine dieser Person weiß, dass jemand anderes ein Blatt gesperrt hält. */
const expectSheetsLocked = async (page: Page) => {
  const engine = await engineFrame(page);
  const isLocked = () =>
    engine.evaluate(() => {
      type Api = { asc_isWorkbookLocked(): boolean };
      return (window as unknown as { Asc: { editor: Api } }).Asc.editor.asc_isWorkbookLocked();
    });
  await expect.poll(isLocked).toBe(true);
};

const openAlone = async (anna: Page, testInfo: TestInfo) => {
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(anna, "preise.xlsx", collectErrors(anna));
  await expect(tabs(anna)).toHaveCount(2);
};

/** Ben ist da, und Annas neues Blatt ist noch nicht gespeichert; `release` lässt ihr Speichern durch. */
const addingTogether = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const line = await slowLine(anna, ["getLock"]);
  await openAlone(anna, testInfo);
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await expect(tabs(ben)).toHaveCount(2);
  await canUndo(anna);
  line.hold();
  await addSheet(anna);
  await expect(tabs(anna)).toHaveCount(3);
  await expectSheetsLocked(ben);
  return { ben, release: line.release };
};

const expectSameTabs = async (anna: Page, ben: Page, count: number) => {
  for (const page of [anna, ben]) await expect(tabs(page)).toHaveCount(count);
  await expect.poll(() => tabs(ben).allTextContents()).toEqual(await tabs(anna).allTextContents());
};

test("a sheet renamed while another person's new sheet is being saved has its name for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo);
  await renameShown(ben, "Ausgaben");
  release();
  for (const page of [anna, ben]) await expect(tabs(page).filter({ hasText: "Ausgaben" })).toHaveCount(1);
  await expect(nameField(ben)).toBeHidden();
  await expectSameTabs(anna, ben, 3);
  await ben.context().close();
});

test("a sheet renamed right after joining someone who added one alone has its name for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna);
  await openAlone(anna, testInfo);
  await addSheet(anna);
  await expect(tabs(anna)).toHaveCount(3);
  // Allein behält die Engine die Sperre auch nach dem Speichern (cell/api.js _onSaveChanges).
  await expect(anna.getByTestId("editor-status")).toHaveText(/Gespeichert/);
  line.hold();
  // Das Relay wartet beim Beitritt auf Annas Antwort und lässt Ben nach 20 s auch so hinein (collab/joining.ts).
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await expectSheetsLocked(ben);
  await renameShown(ben, "Ausgaben");
  line.release();
  for (const page of [anna, ben]) await expect(tabs(page).filter({ hasText: "Ausgaben" })).toHaveCount(1);
  await expectSameTabs(anna, ben, 3);
  await ben.context().close();
});

test("a sheet added while another person's new sheet is being saved is there for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo);
  await addSheet(ben);
  release();
  await expectSameTabs(anna, ben, 4);
  await ben.context().close();
});

test("a sheet deleted while another person's new sheet is being saved is gone for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo);
  const name = (await ben.getByRole("tab", { selected: true }).textContent()) ?? "";
  await deleteShown(ben);
  release();
  for (const page of [anna, ben]) await expect(page.getByRole("tab", { name, exact: true })).toHaveCount(0);
  await expectSameTabs(anna, ben, 2);
  await ben.context().close();
});

/**
 * Ben fragt gerade, ob er speichern darf, und die Antwort ist noch unterwegs. Was `change` tut, fragt erst danach nach
 * der Sperre (sdkjs common/docscoapi.js askLock), und dazwischen kommt Annas neues Blatt vor seinem an.
 */
const whileBenSaves = async (
  ben: Page,
  browser: Browser,
  testInfo: TestInfo,
  change: (page: Page) => Promise<void>,
) => {
  const line = await slowLine(ben, ["getLock"]);
  await openAlone(ben, testInfo);
  const { page: anna } = await openAs(browser, ben.url(), testInfo);
  await tabs(ben).last().click();
  await expect(tabs(ben).last()).toHaveAttribute("aria-selected", "true");
  await goTo(ben, "F20");
  await canUndo(ben);
  line.hold();
  await ben.keyboard.type("Hallo");
  await ben.keyboard.press("Enter");
  const engine = await engineFrame(ben);
  const canSave = () =>
    engine.evaluate(
      () => (window as unknown as { Asc: { editor: { canSave: boolean } } }).Asc.editor.canSave,
    );
  await expect.poll(canSave).toBe(false);
  await change(ben);
  await addSheet(anna);
  await expect(tabs(anna)).toHaveCount(3);
  await line.othersFirst();
  line.release();
  return anna;
};

test("a rename meets the sheet shown, also when another person's new sheet arrives before the answer", async ({
  page: ben,
  browser,
}, testInfo) => {
  const anna = await whileBenSaves(ben, browser, testInfo, (page) => renameShown(page, "Ausgaben"));
  for (const page of [anna, ben])
    await expect.poll(() => tabs(page).allTextContents()).toEqual(["Preise", "Tabelle1", "Ausgaben"]);
});

test("two sheets added at the same moment never have the same name", async ({
  page: ben,
  browser,
}, testInfo) => {
  const anna = await whileBenSaves(ben, browser, testInfo, addSheet);
  for (const page of [anna, ben])
    await expect
      .poll(() => tabs(page).allTextContents())
      .toEqual(["Preise", "Tabelle1", "Notizen", "Tabelle2"]);
});

test("a deletion meets the sheet shown while the font for another person's change loads", async ({
  page: ben,
  browser,
}, testInfo) => {
  await openAlone(ben, testInfo);
  const { page: anna } = await openAs(browser, ben.url(), testInfo);
  await tabs(ben).last().click();
  await expect(tabs(ben).last()).toHaveAttribute("aria-selected", "true");
  const fonts = Promise.withResolvers<void>();
  const asked = ben.waitForRequest(/\/fonts\/\d+/);
  await ben.route(/\/fonts\/\d+/, async (route) => {
    await fonts.promise;
    await route.continue();
  });
  // Annas Blatt und die Schrift darin kommen in einer Änderung an.
  const engine = await engineFrame(anna);
  const saveEvery = (seconds: number) =>
    engine.evaluate((gap) => {
      type Api = { asc_setAutoSaveGap(seconds: number): void };
      (window as unknown as { Asc: { editor: Api } }).Asc.editor.asc_setAutoSaveGap(gap);
    }, seconds);
  await saveEvery(0);
  await addSheet(anna);
  await expect(tabs(anna)).toHaveCount(3);
  await goTo(anna, "B2");
  await anna.keyboard.type("漢字");
  await anna.keyboard.press("Enter");
  await goTo(anna, "B2");
  await expect(formulaBar(anna)).toHaveValue("漢字");
  await saveEvery(1);
  await asked;
  await expect(tabs(ben)).toHaveCount(2);
  await deleteShown(ben);
  await expect(ben.getByRole("status").filter({ hasText: "Wartet auf andere" })).toBeVisible();
  fonts.resolve();
  for (const page of [anna, ben])
    await expect.poll(() => tabs(page).allTextContents()).toEqual(["Preise", "Tabelle1"]);
});

/** Jede Nachricht dieser Person ist `ms` unterwegs, hin wie zurück. */
const delayLine = (page: Page, ms: number) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const relay = socket.connectToServer();
    relay.onMessage((message) => void setTimeout(() => socket.send(message), ms));
    socket.onMessage((message) => void setTimeout(() => relay.send(message), ms));
  });

test("sheets that three people add at once are in the same order for all", async ({
  page: anna,
  browser,
}, testInfo) => {
  await delayLine(anna, 150);
  await openAlone(anna, testInfo);
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  const { page: carla } = await openAs(browser, anna.url(), testInfo);
  const people = [anna, ben, carla];
  for (const count of [5, 8, 11]) {
    await Promise.all(people.map(addSheet));
    await expectSameTabs(anna, ben, count);
    await expectSameTabs(anna, carla, count);
  }
  for (const page of [ben, carla]) await page.context().close();
});

test("when another person keeps the sheets locked, the editor says so and keeps the name typed", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, release } = await addingTogether(anna, browser, testInfo);
  await renameShown(ben, "Ausgaben");
  await expect(ben.getByRole("dialog").getByRole("alert")).toContainText("Nicht umbenannt");
  await expect(nameField(ben)).toHaveValue("Ausgaben");
  await ben.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();

  await addSheet(ben);
  await expect(ben.getByRole("status").filter({ hasText: "Kein Blatt hinzugefügt" })).toBeVisible();

  // Nichts davon kommt später doch noch.
  release();
  await expectSameTabs(anna, ben, 3);
  await expect(tabs(ben).filter({ hasText: "Ausgaben" })).toHaveCount(0);
  await ben.context().close();
});
