import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  upload,
} from "./app";
import { engineFrame } from "./engine-failure";
import { goTo } from "./sheet";
import { test } from "./test";

/** Die Blattleiste auf einem schmalen Handy: Das Blatt, das man sieht, steht auch im Bild. */
test.use({ viewport: { width: 360, height: 740 } });

// 95 %: Am Ende der Leiste bleibt vom gerundeten Scrollen ein Bruchteil eines Pixels übrig.
test("the tab of the sheet shown is in view, after adding one and after opening", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  const selected = page.getByRole("tab", { selected: true });
  const tabs = page.getByRole("tab");
  for (const count of [3, 4, 5, 6]) {
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(count);
  }
  await expect(selected).toBeInViewport({ ratio: 0.95 });

  // Gespeichert mit dem letzten Blatt im Bild, so geht die Datei auch wieder auf.
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await save(page);
  await page.goto(`/edit/${openFileId(page)}`);
  await expectEditorReady(page, collectErrors(page));
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
  await expect(tabs.first()).not.toBeInViewport({ ratio: 0.95 });

  // Das Handy quer gehalten und zurückgedreht.
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(tabs.first()).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
});

test("the tab of the sheet shown stays in view, with a longer name and on the way back", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  const tabs = page.getByRole("tab");
  const firstName = await tabs.first().textContent();
  for (const count of [3, 4, 5, 6]) {
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(count);
  }
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await tabs.last().dblclick();
  await page.getByRole("textbox", { name: "Name des Blatts" }).fill("Ein recht langer Name");
  await page.keyboard.press("Enter");
  await expect(tabs.last()).toHaveText("Ein recht langer Name");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
  await expect(tabs.first()).not.toBeInViewport({ ratio: 0.95 });

  // Über das Namensfeld zurück zum ersten Blatt, ohne die Leiste selbst zu berühren.
  await goTo(page, `${firstName}!A1`);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.first()).toBeInViewport({ ratio: 0.95 });
});

test("a tab wider than the row shows the beginning of its name", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  await page.getByRole("tab").last().dblclick();
  const name = "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW";
  await page.getByRole("textbox", { name: "Name des Blatts" }).fill(name);
  await page.keyboard.press("Enter");
  const tab = page.getByRole("tab", { name });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const left = async (locator: Locator) => (await locator.boundingBox())?.x ?? Number.NaN;
  const row = page.getByRole("tablist", { name: "Blätter" });
  await expect.poll(async () => Math.abs((await left(tab)) - (await left(row)))).toBeLessThan(2);
});

type SheetLocks = {
  getLockInfo(type: number, subType: null, sheetId: string, id: string): object;
  getLockIntersection(wanted: object, holder: number, onlyWholeSheets: boolean): unknown;
};

/**
 * Wartet, bis niemand sonst ein Blatt sperrt. Wer eines hinzufügt, hält die Sperre, bis sein Speichern beim Relay ist;
 * so lange lehnt die Engine der anderen das Umbenennen ab (cell/api.js asc_renameWorksheet fragt mit
 * c_oAscLockTypeElem.Sheet, 3; cell/model/CollaborativeEditing.js getLockIntersection mit kLockTypeOther, 3).
 */
const expectSheetsFree = async (page: Page) => {
  const engine = await engineFrame(page);
  const isLocked = () =>
    engine.evaluate(() => {
      const { Asc } = window as unknown as {
        Asc: {
          editor: {
            collaborativeEditing: SheetLocks;
            wbModel: { getActiveWs(): { getId(): string } };
          };
        };
      };
      const { collaborativeEditing: locks, wbModel } = Asc.editor;
      const id = wbModel.getActiveWs().getId();
      return locks.getLockIntersection(locks.getLockInfo(3, null, id, id), 3, false) !== false;
    });
  await expect.poll(isLocked).toBe(false);
};

test("the tab of the sheet shown stays in view when another person renames a sheet before it", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  const tabs = page.getByRole("tab");
  for (const count of [3, 4, 5, 6]) {
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(count);
  }
  const other = await openAs(browser, page.url(), testInfo);
  const theirs = other.page.getByRole("tab");
  await expect(theirs).toHaveCount(6);
  await tabs.last().click();
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });

  await expectSheetsFree(other.page);
  await theirs.first().click();
  await theirs.first().dblclick();
  await other.page.getByRole("textbox", { name: "Name des Blatts" }).fill("Ein recht langer Name");
  await other.page.keyboard.press("Enter");
  await expect(tabs.first()).toHaveText("Ein recht langer Name");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
  await other.page.context().close();
});
