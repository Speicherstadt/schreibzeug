import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  signIn,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { test } from "./test";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

type Paragraph = { GetText?: (options: object) => string };

/** Die Absätze in der Kopie einer Seite (word/Editor/Document.js Content, Paragraph.js GetText); nur für Tests. */
const paragraphs = async (page: Page): Promise<string[]> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as {
        editor: { WordControl: { m_oLogicDocument: { Content: Paragraph[] } } };
      }
    ).editor;
    return engine.WordControl.m_oLogicDocument.Content.map((item) => item.GetText?.({}).trim() ?? "").filter(
      Boolean,
    );
  });
};

/**
 * Dieselbe Datei in einem eigenen Browser: In einem gemeinsamen bekommt nur das vordere Fenster
 * Tasten in die Engine, und hier tippen alle zugleich.
 */
const openInOwnBrowser = async (own: Browser, url: string, testInfo: TestInfo) => {
  const context = await own.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return page;
};

/** So viele, dass es ohne Sperre auch zu zweit auffällt. */
const LINES = 15;

/** Tippt Zeilen mit Enter an das Ende der `line`-ten Zeile. */
const typeLines = async (page: Page, name: string, line: number) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  for (let down = 0; down < line; down++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  for (let n = 1; n <= LINES; n++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`${name} ${n}`, { delay: 40 });
  }
};

// Ob jede Taste ankommt, prüft typing-together.spec.ts; hier zählt, dass alle dasselbe sehen.
for (const names of [
  ["Anna", "Ben"],
  ["Anna", "Ben", "Cem"],
]) {
  test(`${names.length} people typing at once end up with the same order of paragraphs (#380)`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    const url = new URL(page.url(), baseURL).href;
    const fileId = openFileId(page);
    const others = await Promise.all(names.slice(1).map(() => browser.browserType().launch()));
    try {
      const pages = [page, ...(await Promise.all(others.map((own) => openInOwnBrowser(own, url, testInfo))))];
      // Jede Person bekommt eine eigene Zeile, sonst teilten alle denselben Absatz.
      await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
      await page.keyboard.press("Control+Home");
      for (const name of names) {
        await page.keyboard.type(`${name}s Zeile`);
        await page.keyboard.press("Enter");
      }
      const start = await paragraphs(page);
      for (const one of pages) await expect.poll(() => paragraphs(one), { timeout: 30_000 }).toEqual(start);

      await Promise.all(pages.map((one, index) => typeLines(one, names[index] as string, index)));

      await expect(async () => {
        const xml = await storedXml(page, fileId);
        const stored = paragraphTexts(xml).map((text) => text.trim());
        expect(stored.length).toBeGreaterThan(start.length + names.length);
        for (const one of pages) expect(await paragraphs(one)).toEqual(stored.filter(Boolean));
      }).toPass({ timeout: 45_000, intervals: [1_000] });
    } finally {
      for (const own of others) await own.close();
    }
  });
}
