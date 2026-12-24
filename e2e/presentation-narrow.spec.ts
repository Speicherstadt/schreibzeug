import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/**
 * Eine Präsentation in wenig Platz: Neben den Kommentaren bleibt der Engine am Handy kaum Breite. Sie
 * zeichnete dann Miniaturen mit negativer Breite und kam nicht mehr zurück (#419).
 */

/** Ob die Seite binnen fünf Sekunden antwortet; hängt sie, kommt auch von `evaluate` nichts zurück. */
const answers = (page: Page) =>
  Promise.race([
    page.evaluate(() => new Promise<boolean>((done) => setTimeout(() => done(true), 500))),
    new Promise<boolean>((done) => setTimeout(() => done(false), 5_000)),
  ]);

const open = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
};

const comments = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^Kommentare/ });

type SlideWindow = {
  editor: {
    WordControl: {
      Thumbnails: { m_arrPages: { cachedImage: { image: { width: number; height: number } } | null }[] };
    };
  };
};

/** Die Größe der gezeichneten Miniaturen, je Folie. */
const thumbnails = (page: Page): Promise<string[]> =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("body")
    .evaluate(() =>
      (window as unknown as SlideWindow).editor.WordControl.Thumbnails.m_arrPages.map(({ cachedImage }) =>
        cachedImage ? `${cachedImage.image.width}×${cachedImage.image.height}` : "keine",
      ),
    );

test("a presentation answers beside the comments in a narrow window, and is as before in a wide one", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  await comments(page).click();
  await expect.poll(async () => (await thumbnails(page)).includes("keine")).toBe(false);
  const wide = await thumbnails(page);
  for (const width of [420, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(500);
    expect(await answers(page)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(() => thumbnails(page)).toEqual(wide);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });

  test("a presentation answers while the comments open and close", async ({ page }, testInfo) => {
    await open(page, testInfo);
    if (!(await comments(page).isVisible())) await page.getByRole("button", { name: "Werkzeuge" }).tap();
    await comments(page).tap();
    const panel = page.getByRole("complementary", { name: "Kommentare" });
    await expect(panel).toBeVisible();
    await page.waitForTimeout(500);
    expect(await answers(page)).toBe(true);
    await panel.getByRole("button", { name: "Kommentare schließen" }).tap();
    await expect(panel).toHaveCount(0);
    expect(await answers(page)).toBe(true);
  });
});
