import { expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  storedDocx,
  storedXml,
} from "./app";
import { paragraphTexts, partXml } from "./docx";
import { test } from "./test";

/**
 * Kommt die Schrift für Getipptes, während eine Kopie von vorher noch hochlädt, steht der Text im Dokument, aber
 * nicht in der Datei. „Gespeichert“ darf erst dastehen, wenn er auch dort ist (document.ts savedMarks).
 */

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

for (const [kind, storedText] of [
  ["Dokument", documentText],
  ["Präsentation", slideText],
] as const)
  test(`${kind}, text whose font arrives during a save is not called saved before it is in the file`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const font = await holdBack(page, /\/fonts\//, "GET");
    const upload = await holdBack(page, "**/content", "PUT");
    await page.keyboard.type("Tag 日 neu");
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
    expect(await storedText(page)).toBe("Tag 日 neu");
  });
