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
  storedXml,
  upload,
} from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const vortrag = join(import.meta.dirname, "../test-files/vortrag.pptx");

/*
 * Übernimmt die Engine Änderungen der anderen Person, verwirft sie Eingaben, bis die Schriften dazu
 * geladen sind (docs/collaboration.md, „Typing while the engine is busy“). Die Tests halten diese
 * Schriftdateien an und geben sie selbst frei: Was dazwischen getippt wird, fällt sicher hinein.
 */

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Ob die Engine gerade keine Eingaben annimmt (common/apiBase.js isLongAction); nur für Tests. */
const isBlocked = async (page: Page): Promise<boolean> =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as { Asc: { editor: { isLongAction(): boolean } } }).Asc.editor.isLongAction(),
  );

/**
 * Die Absätze in der Engine einer Seite (word/Editor/Paragraph.js GetText), ohne das Leerzeichen am
 * Ende, das sie beim Einfügen manchmal setzt; nur für Tests.
 */
const paragraphs = async (page: Page): Promise<string[]> =>
  (await engineFrame(page)).evaluate(() => {
    type Logic = { Content: { GetText(): string }[] };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    return editor.WordControl.m_oLogicDocument.Content.map((each) => each.GetText().trimEnd());
  });

/** Hält ab jetzt jede Schriftdatei dieser Seite an, bis `release` sie freigibt. */
const holdFonts = async (page: Page): Promise<() => void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(/\/fonts\/\d+/, async (route) => {
    await promise;
    await route.continue();
  });
  return resolve;
};

const openAs = async (browser: Browser, url: string, testInfo: TestInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  await page.goto(url);
  await expectEditorReady(page, collectErrors(page));
  return page;
};

/** Zwei Personen in hello.docx, Annas Cursor am Anfang, Bens am Ende. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo);
  for (const [who, key] of [
    [ben, "Control+End"],
    [page, "Control+Home"],
  ] as const) {
    await who.bringToFront();
    await who.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await who.keyboard.press(key);
  }
  return { ben, fileId: openFileId(page) };
};

/** Ben tippt; Annas Engine übernimmt es und wartet auf ihre Schriften. Ergibt, was sie freigibt. */
const blockEngine = async (page: Page, ben: Page): Promise<() => void> => {
  const release = await holdFonts(page);
  await ben.keyboard.type("B");
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(true);
  return release;
};

/** Beide haben denselben Text, und Annas Dokument beginnt so. */
const expectText = async (page: Page, ben: Page, start: string[]) => {
  await expect.poll(async () => (await paragraphs(page)).slice(0, start.length)).toEqual(start);
  await expect.poll(() => paragraphs(ben), { timeout: 30_000 }).toEqual(await paragraphs(page));
};

test("keys pressed while the other person's changes arrive come after them, in order", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId } = await openTogether(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("Abx");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("c d");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ef");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("g");
  expect(await isBlocked(page)).toBe(true);
  release();
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(false);
  await expectText(page, ben, ["Abc d", "EgfHallo Schreibzeug"]);
  // Danach geht es am selben Cursor weiter. Mitten im Wort gilt „Fett“ für das ganze Wort, wie ohne Sperre.
  await page.keyboard.type("h");
  await expectText(page, ben, ["Abc d", "EghfHallo Schreibzeug"]);
  await expect
    .poll(() => storedXml(page, fileId), { timeout: 30_000 })
    .toMatch(/<w:b\/>(?:(?!<\/w:r>).)*<w:t[^>]*>EghfHallo/s);
});

/** Eine langsame Verbindung: Was das Relay dieser Seite antwortet, kommt eine halbe Sekunde später. */
const slowRelay = (page: Page) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => setTimeout(() => socket.send(message), 500));
  });

test("keys pressed right after Enter wait for the relay's lock", async ({ page, browser }, testInfo) => {
  await slowRelay(page);
  const { ben } = await openTogether(page, browser, testInfo);
  // Im Tempo einer Person: Manche Taste fällt in die Sperre, manche dazwischen, manche ins Nachreichen.
  for (const line of ["abcd", "efgh", "ijkl"]) {
    await page.keyboard.type(line, { delay: 90 });
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("mn");
  await expectText(page, ben, ["abcd", "efgh", "ijkl", "mnHallo Schreibzeug"]);
});

test("a click waits for what was typed before it, and copying takes its turn", async ({
  page,
  browser,
}, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await slowRelay(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.press("Enter");
  await page.keyboard.type("cd");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+c");
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 420 } });
  await expectText(page, ben, ["", "cdHallo Schreibzeug"]);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("d");
});

test("nothing waits in a view that takes no text", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const display = async (name: RegExp) => {
    await page.getByRole("menuitem", { name: "Überprüfen", exact: true }).click();
    await page.getByRole("menu", { name: "Überprüfen" }).getByRole("menuitemcheckbox", { name }).click();
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  };
  await display(/Endgültig$/);
  await page.keyboard.type("ab");
  await page.keyboard.press("Enter");
  await display(/Mit Markierungen$/);
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("c");
  await expectText(page, ben, ["cHallo Schreibzeug"]);
});

test("text without keys, input methods and pasting wait as well", async ({ page, browser }, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.evaluate(() => navigator.clipboard.writeText("[eingefügt]"));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  const release = await blockEngine(page, ben);
  const input = await page.context().newCDPSession(page);
  // Emoji-Auswahl, Diktat, Bildschirmtastatur ohne Wortvorschläge: Text ohne Taste.
  await page.keyboard.type("a");
  await input.send("Input.insertText", { text: "bc" });
  await page.keyboard.press("Enter");
  // Eine Eingabemethode und eine Bildschirmtastatur mit Wortvorschlägen setzen Wörter zusammen.
  await input.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await input.send("Input.imeSetComposition", { text: "你", selectionStart: 1, selectionEnd: 1 });
  await input.send("Input.insertText", { text: "你好" });
  await page.keyboard.press("Control+v");
  await page.keyboard.type("z");
  expect(await isBlocked(page)).toBe(true);
  release();
  await expectText(page, ben, ["abc", "你好[eingefügt]zHallo Schreibzeug"]);
});

test("a word still being composed when the changes are in is finished as usual", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const input = await page.context().newCDPSession(page);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("a");
  await input.send("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  release();
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(false);
  await input.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await input.send("Input.insertText", { text: "你" });
  await page.keyboard.type("b");
  await expectText(page, ben, ["a你bHallo Schreibzeug"]);
});

test("what is typed into another field meanwhile stays there", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  // Nach Leerzeichen und Enter holt sich die Engine sonst den Fokus.
  await page.keyboard.type("Ab ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("cd");
  await page.keyboard.press("Control+f");
  const search = page
    .getByRole("searchbox")
    .or(page.getByLabel("Suchen", { exact: true }))
    .first();
  await expect(search).toBeFocused();
  await page.keyboard.type("xyz");
  release();
  await expectText(page, ben, ["Ab", "cdHallo Schreibzeug"]);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("xyz");
});

test("an engine that fails meanwhile takes nothing of it, and other fields go on", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("ab");
  await (await engineFrame(page)).evaluate(() => {
    setTimeout(() => {
      throw new Error("Absichtlicher Fehler (E2E)");
    });
  });
  await page.keyboard.type("cd");
  release();
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(false);
  await page.waitForTimeout(500);
  expect((await paragraphs(page))[0]).toBe("Hallo Schreibzeug");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("xyz");
  await expect(page.getByLabel("Suchen", { exact: true }).first()).toHaveValue("xyz");
});

/** Der Text des Textfelds, in dem jemand schreibt (slide GetTargetDocContent); nur für Tests. */
const textBox = async (page: Page): Promise<string | null> =>
  (await engineFrame(page)).evaluate(() => {
    type Content = { GetText(): string } | null;
    const { editor } = (
      window as unknown as {
        Asc: { editor: { WordControl: { m_oLogicDocument: { Get_TargetDocContent(): Content } } } };
      }
    ).Asc;
    return editor.WordControl.m_oLogicDocument.Get_TargetDocContent()?.GetText().trim() ?? null;
  });

test("a presentation keeps the keys as well", async ({ page, browser }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo);
  // Bens Untertitel, Annas Titel.
  for (const [who, height] of [
    [ben, 0.51],
    [page, 0.4],
  ] as const) {
    await who.bringToFront();
    const frame = who.getByTestId("engine-frame");
    const box = await frame.boundingBox();
    if (!box) throw new Error("The engine frame is not visible.");
    await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * height } });
    await expect.poll(() => textBox(who)).not.toBeNull();
    await who.keyboard.press("End");
  }
  const title = await textBox(page);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("abx");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("c d");
  expect(await isBlocked(page)).toBe(true);
  release();
  await expect.poll(() => textBox(page)).toBe(`${title}abc d`);
});
