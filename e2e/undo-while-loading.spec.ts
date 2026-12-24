import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  signIn,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";

type Content = { GetText(options: object): string };
type LogicDocument = {
  /** Was Strg+Z tut (word/Editor/Document.js, slide/Editor/Format/Presentation.js). */
  Document_Undo(): void;
  Content?: Content[];
  Slides?: { cSld: { spTree: { txBody?: { content: Content } }[] } }[];
};
type EngineWindow = {
  editor: { WordControl: { m_oLogicDocument: LogicDocument } };
  /** Fremde Änderungen, die angekommen, aber noch nicht übernommen sind. */
  AscCommon: { CollaborativeEditing: { m_aChanges: unknown[] } };
};

const engineOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Der Text in der Kopie einer Seite; nur für Tests. */
const textOf = async (page: Page) =>
  (await engineOf(page)).evaluate(() => {
    const { Content, Slides } = (window as unknown as EngineWindow).editor.WordControl.m_oLogicDocument;
    const boxes = Slides?.[0]?.cSld.spTree.flatMap(({ txBody }) => (txBody ? [txBody.content] : []));
    return (Content ?? boxes ?? []).map((part) => part.GetText({}).trim()).join("|");
  });

/** In einem gemeinsamen Browser bekäme nur das vordere Fenster Tasten in die Engine. */
const openInOwnBrowser = async (own: Browser, url: string, testInfo: TestInfo) => {
  const context = await own.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return page;
};

/** Klickt in das Dokument oder ein Textfeld der Folie (Anteil ihrer Höhe) und tippt an das Ende der Zeile. */
const typeAt = async (page: Page, share: number, text: string) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * share } });
  await page.waitForTimeout(500);
  await page.keyboard.press("End");
  await page.keyboard.type(text, { delay: 30 });
};

/** Nimmt in dem Moment zurück, in dem eine fremde Änderung da, aber noch nicht übernommen ist. */
const undoOnceChangesArrive = async (page: Page) =>
  (await engineOf(page)).evaluate(
    () =>
      new Promise<void>((done) => {
        const { editor, AscCommon } = window as unknown as EngineWindow;
        const timer = setInterval(() => {
          if (AscCommon.CollaborativeEditing.m_aChanges.length === 0) return;
          clearInterval(timer);
          editor.WordControl.m_oLogicDocument.Document_Undo();
          done();
        }, 1);
      }),
  );

for (const { file, part, anna, bens } of [
  { file: "hello.docx", part: "word/document.xml", anna: 0.27, bens: 0.32 },
  { file: "vortrag.pptx", part: "ppt/slides/slide1.xml", anna: 0.4, bens: 0.51 },
]) {
  test(`undoing while fonts load for someone else's changes does not end saving (${file}, #497)`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await openDocument(page, file, errors);
    const own = await browser.browserType().launch();
    try {
      const ben = await openInOwnBrowser(own, new URL(page.url(), baseURL).href, testInfo);
      await typeAt(page, anna, "Anna");
      await expect.poll(() => textOf(ben), { timeout: 15_000 }).toContain("Anna");

      // Langsames Netz: Bens erste Änderung lässt Annas Engine Schriften nachladen.
      await page.route(/\/fonts\//, async (route) => {
        await new Promise((done) => setTimeout(done, 1_500));
        await route.continue();
      });
      const undone = undoOnceChangesArrive(page);
      await typeAt(ben, bens, "Ben");
      await undone;
      // Zurückgenommen ist die letzte eigene Eingabe, bei beiden.
      for (const one of [page, ben])
        await expect.poll(() => textOf(one), { timeout: 20_000 }).not.toContain("Anna");

      await typeAt(page, anna, "DANACH");
      await expect.poll(() => textOf(ben), { timeout: 20_000 }).toContain("DANACH");
      await expect.poll(async () => (await textOf(page)) === (await textOf(ben))).toBe(true);
      const stored = async () =>
        partXml(await storedDocx(page, openFileId(page)), part).replace(/<[^>]+>/g, "");
      await expect.poll(stored, { timeout: 20_000 }).toContain("DANACH");
    } finally {
      await own.close();
    }
  });
}
