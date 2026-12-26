import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { copyElsewhere } from "./clipboard";
import { paragraphTexts, partXml } from "./docx";
import { type Field, fieldState, openField } from "./pdf-page";
import { test } from "./test";

/**
 * Kommt die Schrift für Getipptes, während eine Kopie von vorher noch hochlädt, steht der Text im Dokument, aber
 * nicht in der Datei. „Gespeichert“ darf erst dastehen, wenn er auch dort ist (document.ts savedMarks).
 */

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const TEXT = "Tag 日 neu";

/** Hält Anfragen an, bis `release` sie freigibt; `asked` wartet auf die erste. */
const holdBack = async (page: Page, url: string | RegExp, method: string) => {
  const asked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.continue();
    asked.resolve();
    await released.promise;
    await route.continue();
  });
  return { asked: asked.promise, release: released.resolve };
};

const isLoading = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() =>
    (window as unknown as { editor: { isLongAction(): boolean } }).editor.isLongAction(),
  );
};

const openNew = async (page: Page, testInfo: TestInfo, kind: "Dokument" | "Präsentation") => {
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Neu");
  await expectEditorReady(page, collectErrors(page));
  await copyElsewhere(page, TEXT);
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // Auf die Seite, in der Präsentation in den Titel rechts von der Folienliste.
  const title = { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 };
  await frame.click({ position: kind === "Dokument" ? { x: 640, y: 210 } : title });
};

const documentText = async (page: Page) => paragraphTexts(await storedXml(page, openFileId(page))).join("|");
const slideText = async (page: Page) => {
  const slide = partXml(await storedDocx(page, openFileId(page)), "ppt/slides/slide1.xml");
  return [...slide.matchAll(/<a:t>([^<]*)/g)].map(([, part]) => part).join("");
};

const type = (page: Page) => page.keyboard.type(TEXT);
/** Den Schritt dafür beginnt die Engine vor dem Laden und füllt ihn erst danach (word/api.js asc_PasteData). */
const paste = (page: Page) => page.keyboard.press("Control+v");

for (const [kind, storedText, way, enter] of [
  ["Dokument", documentText, "typed", type],
  ["Präsentation", slideText, "typed", type],
  ["Dokument", documentText, "pasted", paste],
  ["Präsentation", slideText, "pasted", paste],
] as const)
  test(`${kind}, ${way} text whose font arrives during a save is not called saved before it is in the file`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const font = await holdBack(page, /\/fonts\//, "GET");
    const upload = await holdBack(page, "**/content", "PUT");
    await enter(page);
    await font.asked;
    await page.keyboard.press("Control+s");
    await upload.asked;
    font.release();
    await expect.poll(() => isLoading(page)).toBe(false);
    upload.release();
    // In jedem Bild: Das falsche „Gespeichert“ stand nur ein, zwei Sekunden da, bis die Engine den Rest sendete.
    await page.waitForFunction(
      () => document.querySelector('[data-testid="editor-status"]')?.textContent === "Gespeichert",
    );
    expect(await storedText(page)).toBe(TEXT);
  });

test("PDF, a first character that waits for its font counts as not saved", async ({ page }, testInfo) => {
  const NAME: Field = { name: "name", at: [240, 716] };
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
  await openField(page, NAME);
  const font = await holdBack(page, /\/fonts\//, "GET");
  await page.keyboard.insertText("日");
  await font.asked;
  const status = page.getByTestId("editor-status");
  await expect(status).toHaveText("Noch nicht gespeichert");
  font.release();
  await expect.poll(async () => (await fieldState(page, NAME.name)).text).toBe("日");
  await expect(status).toHaveText("Noch nicht gespeichert");
});
