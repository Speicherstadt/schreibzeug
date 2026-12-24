import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/**
 * Ein PDF in wenig Platz: Neben den Kommentaren bleiben der Engine am Handy 40 px. Sie zeichnete dann
 * Seiten ohne Größe, warf einen Fehler, und der ganze Editor verschwand (#433).
 */

const open = async (page: Page, testInfo: TestInfo): Promise<string[]> => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return errors;
};
const comments = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^Kommentare/ });
const panel = (page: Page) => page.getByRole("complementary", { name: "Kommentare" });

type PdfWindow = {
  editor: { getDocumentRenderer: () => { drawingPages: { W: number; H: number }[] } };
};
/** Wie groß die Engine die erste Seite zeichnet. */
const pageSize = (page: Page): Promise<number[]> =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("body")
    .evaluate(() => {
      const [first] = (window as unknown as PdfWindow).editor.getDocumentRenderer().drawingPages;
      return [first?.W ?? 0, first?.H ?? 0];
    });

test("a PDF beside the comments survives a narrow window and is as before in a wide one", async ({
  page,
}, testInfo) => {
  const errors = await open(page, testInfo);
  await comments(page).click();
  await expect(panel(page)).toBeVisible();
  await expect.poll(async () => (await pageSize(page))[0]).toBeGreaterThan(300);
  const wide = await pageSize(page);
  for (const width of [400, 375, 360, 340, 320]) {
    await page.setViewportSize({ width, height: 800 });
    // Erst wenn die Engine auf die Breite reagiert hat, sagt die Größe etwas.
    await expect.poll(async () => (await pageSize(page))[0]).toBeLessThan(100);
    expect(Math.min(...(await pageSize(page)))).toBeGreaterThan(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(() => pageSize(page)).toEqual(wide);
  expect(errors.filter((line) => line.includes("drawImage") || line.includes("[engine]"))).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

  test("the comments of a PDF open and close, also held sideways", async ({ page }, testInfo) => {
    const errors = await open(page, testInfo);
    const upright = await pageSize(page);
    await comments(page).tap();
    await expect(panel(page)).toBeVisible();
    // Quer gehalten, dann mit einer Bildschirmtastatur, die kaum Höhe lässt, und wieder hochkant.
    for (const [width, height] of [
      [780, 360],
      [780, 130],
      [360, 780],
      [360, 300],
      [360, 780],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(300);
      await expect(panel(page)).toBeVisible();
      expect(Math.min(...(await pageSize(page)))).toBeGreaterThan(0);
    }
    await panel(page).getByRole("button", { name: "Kommentare schließen" }).tap();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => pageSize(page)).toEqual(upright);
    expect(errors.filter((line) => line.includes("drawImage") || line.includes("[engine]"))).toEqual([]);
  });
});
