/** Rückgängig, während Schriften für die Änderung einer anderen Person laden, und weitertippen. */

import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createFile,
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
import { goTo } from "./sheet";
import { test } from "./test";

type Content = { GetText(options: object): string };
type LogicDocument = {
  /** Was Strg+Z tut (word/Editor/Document.js, slide/Editor/Format/Presentation.js). */
  Document_Undo(): void;
  Content?: Content[];
  Slides?: { cSld: { spTree: { txBody?: { content: Content } }[] } }[];
};
type EngineWindow = {
  editor: { WordControl: { m_oLogicDocument: LogicDocument } };
  Asc: {
    editor: {
      asc_Undo(): void;
      asc_setCellFontName(name: string): void;
      /** common/apiBase.js: ob sie lädt. */
      isLongAction(): boolean;
      wbModel: {
        getActiveWs(): { getRange2(cell: string): { getValue(): string; getFont(): { b?: boolean } } };
      };
    };
  };
  /** Fremde Änderungen, die angekommen, aber noch nicht übernommen sind; `m_arrChanges` in Tabellen. */
  AscCommon: { CollaborativeEditing: { m_aChanges: unknown[]; m_arrChanges?: unknown[] } };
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
        const { editor, Asc, AscCommon } = window as unknown as EngineWindow;
        const timer = setInterval(() => {
          const { m_aChanges, m_arrChanges } = AscCommon.CollaborativeEditing;
          if ((m_arrChanges ?? m_aChanges).length === 0) return;
          clearInterval(timer);
          if (m_arrChanges) Asc.editor.asc_Undo();
          else editor.WordControl.m_oLogicDocument.Document_Undo();
          done();
        }, 1);
      }),
  );

/** Langsames Netz: Die erste fremde Änderung lässt die Engine Schriften nachladen. */
const slowFonts = (page: Page, ms: number) =>
  page.route(/\/fonts\//, async (route) => {
    await new Promise((done) => setTimeout(done, ms));
    await route.continue();
  });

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

      await slowFonts(page, 1_500);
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

test("undoing while fonts load ends for someone who is left alone meanwhile (#497)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const own = await browser.browserType().launch();
  try {
    const ben = await openInOwnBrowser(own, new URL(page.url(), baseURL).href, testInfo);
    await typeAt(page, 0.27, "Anna");
    await expect.poll(() => textOf(ben), { timeout: 15_000 }).toContain("Anna");
    await slowFonts(page, 5_000);
    const undone = undoOnceChangesArrive(page);
    await typeAt(ben, 0.32, "B");
    await undone;
  } finally {
    await own.close();
  }
  await expect.poll(() => textOf(page), { timeout: 20_000 }).not.toContain("Anna");
  await typeAt(page, 0.27, "DANACH");
  await expect.poll(() => textOf(page)).toContain("DANACH");
  const stored = async () => partXml(await storedDocx(page, openFileId(page)), "word/document.xml");
  await expect.poll(stored, { timeout: 20_000 }).toContain("DANACH");
});

const cellOf = async (who: Page, reference: string) =>
  (await engineOf(who)).evaluate(
    (name) => (window as unknown as EngineWindow).Asc.editor.wbModel.getActiveWs().getRange2(name).getValue(),
    reference,
  );

const enter = async (who: Page, reference: string, text: string) => {
  const box = who.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
  await box.fill(reference);
  await box.press("Enter");
  await who.keyboard.type(text, { delay: 30 });
  await who.keyboard.press("Enter");
};

/** Zwei Personen in einer neuen Tabelle. */
const withSheet = async (
  { page, browser, baseURL }: { page: Page; browser: Browser; baseURL: string | undefined },
  testInfo: TestInfo,
  run: (ben: Page) => Promise<void>,
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Gemeinsam");
  await expectEditorReady(page, errors);
  const own = await browser.browserType().launch();
  try {
    await run(await openInOwnBrowser(own, new URL(page.url(), baseURL).href, testInfo));
  } finally {
    await own.close();
  }
};

test("undoing in a spreadsheet while fonts load takes the value back for everyone (#497)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await withSheet({ page, browser, baseURL }, testInfo, async (ben) => {
    await enter(page, "A1", "Anna");
    await expect.poll(() => cellOf(ben, "A1"), { timeout: 15_000 }).toBe("Anna");
    await slowFonts(page, 1_500);
    const undone = undoOnceChangesArrive(page);
    // Eine Schrift, die Annas Engine noch nicht hat.
    await (await engineOf(ben)).evaluate(() =>
      (window as unknown as EngineWindow).Asc.editor.asc_setCellFontName("Courier New"),
    );
    await enter(ben, "B5", "Ben");
    await undone;
    for (const who of [page, ben]) {
      await expect.poll(() => cellOf(who, "A1"), { timeout: 20_000 }).toBe("");
      await expect.poll(() => cellOf(who, "B5"), { timeout: 20_000 }).toBe("Ben");
    }
    await enter(page, "C1", "DANACH");
    await expect.poll(() => cellOf(ben, "C1"), { timeout: 20_000 }).toBe("DANACH");
    // Solange nichts gespeichert ist, hat die Datei noch gar keine Texte.
    await expect(async () => {
      const strings = partXml(await storedDocx(page, openFileId(page)), "xl/sharedStrings.xml");
      expect(strings).toContain("DANACH");
      expect(strings).not.toContain("Anna");
    }).toPass({ timeout: 20_000 });
  });
});

test("a value typed into a spreadsheet right after an undo reaches the others (#497)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  // Bis das Relay antwortet, ist das Zurücknehmen nur vorgemerkt, und die nächste Zelle nimmt schon Text an.
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => setTimeout(() => socket.send(message), 300));
  });
  await withSheet({ page, browser, baseURL }, testInfo, async (ben) => {
    await enter(page, "A1", "Anna");
    await expect.poll(() => cellOf(ben, "A1"), { timeout: 15_000 }).toBe("Anna");
    await page.waitForTimeout(2_000);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.type("Neu", { delay: 10 });
    await page.keyboard.press("Enter");
    // Welche Zelle ausgewählt ist, bestimmt die Engine; zählen muss nur, dass beide dasselbe sehen.
    for (const who of [page, ben])
      await expect
        .poll(async () => (await Promise.all(["A1", "A2"].map((cell) => cellOf(who, cell)))).join("|"), {
          timeout: 20_000,
        })
        .toContain("Neu");
    const [annas, bens] = await Promise.all(
      [page, ben].map(async (who) => Promise.all(["A1", "A2"].map((cell) => cellOf(who, cell)))),
    );
    expect(bens).toEqual(annas);
  });
});

/** A1 bis A4 in der Kopie dieser Person, Fettes mit Stern. */
const columnOf = async (who: Page) =>
  (await engineOf(who)).evaluate(() => {
    const sheet = (window as unknown as EngineWindow).Asc.editor.wbModel.getActiveWs();
    return [1, 2, 3, 4].map((row) => {
      const cell = sheet.getRange2(`A${row}`);
      return cell.getValue() + (cell.getFont().b ? "*" : "");
    });
  });

const isLoading = async (who: Page) =>
  (await engineOf(who)).evaluate(() => (window as unknown as EngineWindow).Asc.editor.isLongAction());

// Tasten verwirft die Engine, solange sie lädt; Knöpfe und Menüs nicht (common/text_input2.js).
for (const { what, act, expected } of [
  {
    what: "a row deleted",
    act: async (page: Page) => {
      await goTo(page, "A2");
      await page.getByRole("button", { name: "Zeilen", exact: true }).click();
      await page.getByRole("menuitem", { name: "Zeile löschen" }).click();
    },
    expected: ["eins", "vier", "", ""],
  },
  {
    what: "a cell made bold",
    act: async (page: Page) => {
      await goTo(page, "A1");
      await page.getByRole("button", { name: "Fett", exact: true }).click();
    },
    expected: ["eins*", "", "vier", ""],
  },
]) {
  test(`${what} while an undo waits for fonts reaches the others (#497)`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    await withSheet({ page, browser, baseURL }, testInfo, async (ben) => {
      await enter(page, "A1", "eins");
      await enter(page, "A3", "vier");
      await enter(page, "B1", "weg");
      await expect.poll(() => cellOf(ben, "B1"), { timeout: 15_000 }).toBe("weg");
      await slowFonts(page, 2_500);
      const undone = undoOnceChangesArrive(page);
      await (await engineOf(ben)).evaluate(() =>
        (window as unknown as EngineWindow).Asc.editor.asc_setCellFontName("Courier New"),
      );
      await enter(ben, "D5", "Ben");
      await undone;
      await expect.poll(() => isLoading(page), { intervals: [20] }).toBe(true);
      await act(page);
      expect(await isLoading(page), "the fonts are still loading").toBe(true);
      await expect.poll(() => isLoading(page)).toBe(false);
      for (const who of [page, ben])
        await expect.poll(() => columnOf(who), { timeout: 20_000 }).toEqual(expected);
      // Beide sehen auch sonst dasselbe, ob das Zurücknehmen noch kam oder dem Neuen wich.
      await expect.poll(async () => (await cellOf(page, "B1")) === (await cellOf(ben, "B1"))).toBe(true);
    });
  });
}
