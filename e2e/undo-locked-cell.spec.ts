import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { canUndo } from "./comments-together";
import { partXml } from "./docx";
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

/**
 * „Rückgängig“ an einer Zelle, in der gerade jemand anderes schreibt (#789). Die Engine fragt dafür nach keiner Sperre:
 * Ihr alter Wert käme bei der anderen Person über deren Eingabe, und die ginge danach hinaus.
 */

const undo = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
};

const write = async (page: Page, cell: string, ...texts: string[]) => {
  await page.bringToFront();
  await goTo(page, cell);
  for (const text of texts) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await canUndo(page);
};

const expectCell = async (pages: Page[], cell: string, text: string) => {
  for (const page of pages) {
    await page.bringToFront();
    await expect(async () => {
      await goTo(page, "J20");
      await goTo(page, cell);
      await expect(formulaBar(page)).toHaveValue(text, { timeout: 1_000 });
    }).toPass();
  }
};

const openForTwo = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files/umsatz.xlsx"), "umsatz.xlsx");
  await openDocument(anna, "umsatz.xlsx", collectErrors(anna));
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await canUndo(anna);
  return ben;
};

/** Ben beginnt zu schreiben und lässt die Zelle offen. */
const startTyping = async (ben: Page, cell: string, text: string) => {
  await ben.bringToFront();
  await goTo(ben, cell);
  await ben.keyboard.type(text);
  // Bis Annas Editor von der Sperre weiß.
  await ben.waitForTimeout(1_000);
};

const notice = (page: Page) => page.getByText("Nicht zurückgenommen");
const stored = async (page: Page, cell: string) => {
  const xml = partXml(await storedDocx(page, openFileId(page)), "xl/worksheets/sheet1.xml");
  return new RegExp(`<c r="${cell}"[^>]*><v>([^<]*)</v>`).exec(xml)?.[1];
};

test("undo leaves a cell alone that someone else is typing into, says so, and works afterwards", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openForTwo(anna, browser, testInfo);
  await write(anna, "F2", "1");
  await write(anna, "F2", "7");
  await expectCell([ben], "F2", "7");

  await startTyping(ben, "F2", "8");
  await undo(anna);
  await expect(notice(anna)).toBeVisible();
  await ben.bringToFront();
  await ben.keyboard.press("Enter");
  await canUndo(ben);
  await expectCell([anna, ben], "F2", "8");
  await save(ben);
  expect(await stored(ben, "F2")).toBe("8");

  // Eine andere Zelle nimmt sie zurück, während er schreibt.
  await write(anna, "G2", "5");
  await startTyping(ben, "F2", "9");
  await undo(anna);
  await expectCell([anna], "G2", "");
  await ben.bringToFront();
  await ben.keyboard.press("Escape");
});

test("undo of several cells waits as a whole for the one someone else is typing into", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openForTwo(anna, browser, testInfo);
  await write(anna, "F2", "1", "2", "3");
  await goTo(anna, "F2:F4");
  await anna.keyboard.press("Delete");
  await canUndo(anna);
  await expectCell([ben], "F3", "");

  await startTyping(ben, "F4", "x");
  await undo(anna);
  await expect(notice(anna)).toBeVisible();
  await expectCell([anna], "F2", "");
  await ben.bringToFront();
  await ben.keyboard.press("Escape");
  await canUndo(ben);

  await undo(anna);
  await expectCell([anna, ben], "F2", "1");
  await expectCell([anna, ben], "F4", "3");
});
