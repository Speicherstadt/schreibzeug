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

/** Der Zoom in Prozent (sdkjs word/Drawing/HtmlPage.js m_nZoomValue). */
const zoomOf = (page: Page): Promise<number> =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("body")
    .evaluate(
      () =>
        (window as unknown as { editor: { WordControl: { m_nZoomValue: number } } }).editor.WordControl
          .m_nZoomValue,
    );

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

test.describe("on a laptop", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("zooming out gets back to the whole page after the comments were open", async ({ page }, testInfo) => {
    await open(page, testInfo);
    const viewMenu = async (entry: string) => {
      await page.getByRole("menubar", { name: "Menü" }).getByRole("menuitem", { name: "Ansicht" }).click();
      await page.getByRole("menuitem", { name: entry, exact: true }).click();
    };
    await viewMenu("Ganze Seite");
    await expect.poll(() => zoomOf(page)).toBeLessThan(50);
    const whole = await zoomOf(page);
    await viewMenu("Vergrößern");
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(whole);
    await comments(page).click();
    await expect(panel(page)).toBeVisible();
    await page.waitForTimeout(300);
    await comments(page).click();
    await expect(panel(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await viewMenu("Verkleinern");
    await expect.poll(() => zoomOf(page)).toBe(whole);
  });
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

  test("zooming out ends at the page that fits, also after the comments were open", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo);
    const fitted = await zoomOf(page);
    expect(fitted).toBeLessThan(50);
    await comments(page).tap();
    await expect.poll(() => zoomOf(page)).toBeLessThan(10);
    await panel(page).getByRole("button", { name: "Kommentare schließen" }).tap();
    await expect.poll(() => zoomOf(page)).toBe(fitted);

    await page.getByRole("button", { name: "Werkzeuge" }).tap();
    const viewMenu = async (entry: string) => {
      await page.getByRole("menubar", { name: "Menü" }).getByRole("menuitem", { name: "Ansicht" }).tap();
      await page.getByRole("menuitem", { name: entry, exact: true }).tap();
    };
    // Unter 50 % endet „Verkleinern“ beim eingepassten Zoom, nicht bei dem neben den Kommentaren.
    await viewMenu("Verkleinern");
    await page.waitForTimeout(500);
    expect(await zoomOf(page)).toBe(fitted);
    // Auch mit eigenem Zoom gedreht, kommt man wieder dorthin.
    await viewMenu("Vergrößern");
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(fitted);
    await page.setViewportSize({ width: 780, height: 360 });
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(300);
    await viewMenu("Verkleinern");
    await expect.poll(() => zoomOf(page)).toBe(fitted);
  });
});
