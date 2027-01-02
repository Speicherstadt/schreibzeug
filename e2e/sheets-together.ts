import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, openAs, openDocument, openOwnFolder, upload } from "./app";
import { canUndo, slowLine } from "./comments-together";
import { engineFrame } from "./engine-failure";

/** Zwei Personen an den Blättern einer Tabelle, für sheets-together.spec.ts und pivot-together.spec.ts. */

export const tabs = (page: Page) => page.getByRole("tab");

export const addSheet = (page: Page) => page.getByRole("button", { name: "Blatt hinzufügen" }).click();

/** Bis die Engine dieser Person weiß, dass jemand anderes ein Blatt gesperrt hält. */
export const expectSheetsLocked = async (page: Page) => {
  const engine = await engineFrame(page);
  const isLocked = () =>
    engine.evaluate(() => {
      type Api = { asc_isWorkbookLocked(): boolean };
      return (window as unknown as { Asc: { editor: Api } }).Asc.editor.asc_isWorkbookLocked();
    });
  await expect.poll(isLocked).toBe(true);
};

/** Wie oft diese Person von selbst speichert; 0: gar nicht. */
export const saveEvery = async (page: Page, seconds: number) => {
  const engine = await engineFrame(page);
  await engine.evaluate((gap) => {
    type Api = { asc_setAutoSaveGap(seconds: number): void };
    (window as unknown as { Asc: { editor: Api } }).Asc.editor.asc_setAutoSaveGap(gap);
  }, seconds);
};

export const openAlone = async (anna: Page, testInfo: TestInfo, file = "preise.xlsx") => {
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files", file), file);
  await openDocument(anna, file, collectErrors(anna));
  await expect(tabs(anna).first()).toBeVisible();
};

/** Ben ist da, und Annas neues Blatt ist noch nicht gespeichert; `release` lässt ihr Speichern durch. */
export const addingTogether = async (
  anna: Page,
  browser: Browser,
  testInfo: TestInfo,
  file = "preise.xlsx",
) => {
  const line = await slowLine(anna, ["getLock"]);
  await openAlone(anna, testInfo, file);
  const count = await tabs(anna).count();
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await expect(tabs(ben)).toHaveCount(count);
  await canUndo(anna);
  line.hold();
  await addSheet(anna);
  await expect(tabs(anna)).toHaveCount(count + 1);
  await expectSheetsLocked(ben);
  return { ben, release: line.release };
};
