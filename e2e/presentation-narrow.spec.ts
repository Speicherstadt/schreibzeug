import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/**
 * Eine Präsentation in wenig Platz: Neben den Kommentaren bleibt der Engine am Handy kaum Breite. Sie
 * zeichnete dann Miniaturen mit negativer Breite, und die Seite antwortete nicht mehr (#419).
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

/** Was in der Liste der Folien gezeichnet ist. */
const thumbnails = (page: Page): Promise<string> =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("canvas#id_thumbnails")
    .evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());

/** Dasselbe, sobald es sich eine halbe Sekunde lang nicht mehr ändert. */
const settledThumbnails = async (page: Page): Promise<string> => {
  const before = await thumbnails(page);
  await page.waitForTimeout(500);
  return (await thumbnails(page)) === before ? before : settledThumbnails(page);
};

test("a presentation answers beside the comments in a narrow window, and is as before in a wide one", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  await comments(page).click();
  const wide = await settledThumbnails(page);
  for (const width of [420, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(500);
    expect(await answers(page)).toBe(true);
  }
  expect((await thumbnails(page)) === wide).toBe(false);
  await page.setViewportSize({ width: 1280, height: 900 });
  // Kein `toBe` auf die Bilder selbst: Die Fehlermeldung zeigte sie als Text.
  await expect.poll(async () => (await thumbnails(page)) === wide).toBe(true);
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
