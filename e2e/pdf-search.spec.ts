import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { pdf } from "../test-files/pdf";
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

/** Alles, was die Engine über die Seiten malt: Treffer, aktueller Treffer, Auswahl (viewer.js onUpdateOverlay). */
const overlayPixels = (page: Page): Promise<number> =>
  page
    .frameLocator('[data-testid="engine-frame"]')
    .locator("#id_overlay")
    .evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
      return Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3]).filter(Boolean).length;
    });

const openPdf = async (page: Page, testInfo: TestInfo, path: string, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, name);
  await openDocument(page, name, errors);
};

const openFormular = (page: Page, testInfo: TestInfo) => openPdf(page, testInfo, formular, "formular.pdf");

type Viewer = { isFullText: boolean };
type PdfApi = { goToPage(page: number): void; getDocumentRenderer(): Viewer };

const engine = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Ob die Engine den Text aller Seiten gelesen hat (pdf/src/viewer.js checkPagesText); nur für Tests. */
const isTextRead = async (page: Page): Promise<boolean> =>
  (await engine(page)).evaluate(
    () => (window as unknown as { Asc: { editor: PdfApi } }).Asc.editor.getDocumentRenderer().isFullText,
  );

const goToPage = async (page: Page, index: number) =>
  (await engine(page)).evaluate(
    (target) => (window as unknown as { Asc: { editor: PdfApi } }).Asc.editor.goToPage(target),
    index,
  );

/** So viele Seiten, dass die Engine ihren Text nach dem Öffnen noch einige Sekunden liest. */
const LONG = 800;

const openLongPdf = async (page: Page, testInfo: TestInfo) => {
  const path = testInfo.outputPath("lang.pdf");
  const lines = Array.from({ length: 35 }, (_, line) => `Zeile ${line + 1} mit etwas Text zum Lesen`);
  const pages = Array.from({ length: LONG }, (_, index) => ({ lines: [`Kapitel ${index + 1}`, ...lines] }));
  writeFileSync(path, pdf(pages));
  await openPdf(page, testInfo, path, "lang.pdf");
};

test("Strg+F finds text in a PDF, and says when there is none", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.keyboard.press("Control+f");
  await field(page).fill("Name");
  await expect(searchBar(page)).toContainText("1 von 1");
  await expect.poll(() => overlayPixels(page)).toBeGreaterThan(0);
  await field(page).fill("zzzqqq");
  await expect(searchBar(page)).toContainText("Keine Treffer");
  await expect.poll(() => overlayPixels(page)).toBe(0);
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

test("Bearbeiten → Suchen opens the search with the cursor in it", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.getByRole("menuitem", { name: "Bearbeiten" }).click();
  await page.getByRole("menuitem", { name: /^Suchen/ }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Name");
  await expect(searchBar(page)).toContainText("1 von 1");
});

test("a PDF offers no replacing, not with Strg+H either", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await page.keyboard.press("Control+h");
  await expect(field(page)).toBeFocused();
  await expect(searchBar(page).getByLabel("Ersetzen durch")).toHaveCount(0);
  await expect(searchBar(page).getByRole("button", { name: /Ersetzen/ })).toHaveCount(0);
});

test("finds text on a page before the one in view while the engine still reads a long PDF", async ({
  page,
}, testInfo) => {
  await openLongPdf(page, testInfo);
  await goToPage(page, LONG - 100);
  await page.keyboard.press("Control+f");
  await field(page).fill("Kapitel 33");
  await expect(searchBar(page)).toContainText("1 von 1", { timeout: 60_000 });
  await expect(page.getByTestId("pdf-position")).toHaveText(/^Seite 3[23] von 800$/);
});

test("a search closed while the engine still reads a long PDF does not move the page", async ({
  page,
}, testInfo) => {
  await openLongPdf(page, testInfo);
  await page.keyboard.press("Control+f");
  await field(page).fill("Kapitel 700");
  await expect(searchBar(page)).toContainText("Keine Treffer");
  // Die Suche startet nach der Tipppause und wartet dann auf den Text der übrigen Seiten.
  await page.waitForTimeout(500);
  await field(page).press("Escape");
  await expect.poll(() => isTextRead(page), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 1 von 800");
});
