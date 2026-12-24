import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/** Strg+F im PDF findet Text, ohne Ersetzen (#284). */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const searchBar = (page: Page) => page.getByRole("search", { name: "Suchen und ersetzen" });
const field = (page: Page) => searchBar(page).getByLabel("Suchen", { exact: true });

/** Die Seitenvorschau von Seite 2 links im Editor. */
const SECOND_THUMBNAIL = { x: 90, y: 350 };

/** Wie viele Bildpunkte der Editor in der Farbe der Treffer malt (pdf/src/viewer.js drawSearchHighlights). */
const markedPixels = (page: Page): Promise<number> =>
  page
    .frameLocator('[data-testid="engine-frame"]')
    .locator("body")
    .evaluate((body) =>
      [...body.querySelectorAll("canvas")].reduce((sum, canvas) => {
        const pixels = canvas.width * canvas.height > 0 && canvas.getContext("2d");
        if (!pixels) return sum;
        const { data } = pixels.getImageData(0, 0, canvas.width, canvas.height);
        const isMark = (i: number) => {
          const [red = 0, green = 0, blue = 0, alpha = 0] = data.subarray(i, i + 4);
          return alpha > 0 && red > 180 && green > 140 && green < 230 && blue < 90;
        };
        return sum + Array.from({ length: data.length / 4 }, (_, i) => isMark(i * 4)).filter(Boolean).length;
      }, 0),
    );

const openFormular = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
};

test("Strg+F finds text in a PDF, and says when there is none", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.keyboard.press("Control+f");
  await field(page).fill("Name");
  await expect(searchBar(page)).toContainText("1 von 1");
  await field(page).fill("zzzqqq");
  await expect(searchBar(page)).toContainText("Keine Treffer");
});

test("marks the matches in view and goes to the page of the match", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  const position = page.getByTestId("pdf-position");
  await page.keyboard.press("Control+f");
  // Der Treffer steht oben auf Seite 2, die beim Öffnen nicht zu sehen ist; markiert wird nur Sichtbares.
  await field(page).fill("Seite");
  await expect(searchBar(page)).toContainText("1 von 1");
  await expect.poll(() => markedPixels(page)).toBeGreaterThan(0);
  // Von Seite 2 aus liegt der einzige Treffer davor: Die Suche fängt vorn wieder an.
  await page.getByTestId("engine-frame").click({ position: SECOND_THUMBNAIL });
  await expect(position).toHaveText("Seite 2 von 2");
  await field(page).fill("Name");
  await expect(searchBar(page)).toContainText("1 von 1");
  await expect(position).toHaveText("Seite 1 von 2");
  await expect.poll(() => markedPixels(page)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(searchBar(page)).toHaveCount(0);
  await expect.poll(() => markedPixels(page)).toBe(0);
});

test("Enter and the arrows go through the matches", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.keyboard.press("Control+f");
  await field(page).fill("ei");
  await expect(searchBar(page)).toContainText("1 von 4");
  await page.keyboard.press("Enter");
  await expect(searchBar(page)).toContainText("2 von 4");
  await searchBar(page).getByRole("button", { name: "Vorheriger Treffer" }).click();
  await expect(searchBar(page)).toContainText("1 von 4");
  await field(page).press("Shift+Enter");
  await expect(searchBar(page)).toContainText("4 von 4");
});

test("a PDF offers no replacing, not with Strg+H either", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.keyboard.press("Control+h");
  await expect(field(page)).toBeFocused();
  await expect(searchBar(page).getByLabel("Ersetzen durch")).toHaveCount(0);
  await expect(searchBar(page).getByRole("button", { name: /Ersetzen/ })).toHaveCount(0);
});
