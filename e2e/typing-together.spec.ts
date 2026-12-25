import { join } from "node:path";
import { type Browser, devices, expect, type Page, type TestInfo } from "@playwright/test";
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
import { test } from "./test";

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

const openAs = async (
  browser: Browser,
  url: string,
  testInfo: TestInfo,
  prepare?: (page: Page) => Promise<unknown>,
) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await prepare?.(page);
  await signIn(page, credentialsFor(testInfo));
  await page.goto(url);
  await expectEditorReady(page, collectErrors(page));
  return page;
};

/** Zwei Personen in hello.docx, Annas Cursor am Anfang, Bens am Ende; `prepareBen` läuft, bevor Ben öffnet. */
const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  prepareBen?: (ben: Page) => Promise<unknown>,
) => {
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo, prepareBen);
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

/**
 * Ben tippt ein Zeichen, zu dem der Engine noch eine Schrift fehlt; Annas Engine übernimmt es und wartet darauf.
 * Ergibt, was sie freigibt.
 */
const blockEngine = async (page: Page, ben: Page): Promise<() => void> => {
  const release = await holdFonts(page);
  await ben.keyboard.type("가");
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

test("text typed after a click goes where the click was", async ({ page, browser }, testInfo) => {
  await slowRelay(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.press("Enter");
  await page.keyboard.type("cd");
  // Unter den Text: Der Cursor steht dann am Ende.
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 420 } });
  await page.keyboard.type("x");
  // Auch lange nach der Sperre.
  await page.waitForTimeout(1500);
  await page.keyboard.type("y");
  await expectText(page, ben, ["", "cdHallo Schreibzeug", "Zweiter Absatz mit kursivem Text.xy"]);
});

test("nothing waits in a view that takes no text", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const display = async (name: RegExp) => {
    await page.getByRole("menuitem", { name: "Überprüfen", exact: true }).click();
    await page.getByRole("menu", { name: "Überprüfen" }).getByRole("menuitemradio", { name }).click();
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

test("text without keys and input methods wait as well", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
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
  await page.keyboard.type("z");
  expect(await isBlocked(page)).toBe(true);
  release();
  await expectText(page, ben, ["abc", "你好zHallo Schreibzeug"]);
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

test("an engine that fails while it takes what waited says so and takes no more", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await (await engineFrame(page)).evaluate(() => {
    type Logic = { AddToParagraph: (item: unknown) => void };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    editor.WordControl.m_oLogicDocument.AddToParagraph = () => {
      throw new Error("Absichtlicher Fehler (E2E)");
    };
  });
  await page.keyboard.type("ab");
  release();
  // Wie nach jedem Ausfall: nur noch ansehen (common/apiBase.js sendUnhandledError).
  await expect
    .poll(async () =>
      (await engineFrame(page)).evaluate(
        () => (window as unknown as { Asc: { editor: { isViewMode: boolean } } }).Asc.editor.isViewMode,
      ),
    )
    .toBe(true);
});

test("searching waits for what was typed before and replaces no match with it", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("ab");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("Schreibzeug");
  // Die Suche läuft kurz nach dem letzten Zeichen los (search-bar.tsx).
  await page.waitForTimeout(1000);
  release();
  await expectText(page, ben, ["abHallo Schreibzeug"]);
  await expect(page.getByText("1 von 1", { exact: true })).toBeVisible();
});

test("words of an input method begun before the changes stay whole and in order", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  await expect.poll(async () => (await paragraphs(page))[0]).toBe("nHallo Schreibzeug");
  const release = await blockEngine(page, ben);
  await input.send("Input.insertText", { text: "你" });
  await page.keyboard.press("Enter");
  await input.send("Input.imeSetComposition", { text: "h", selectionStart: 1, selectionEnd: 1 });
  await input.send("Input.insertText", { text: "好" });
  await page.keyboard.type("cd");
  release();
  await expectText(page, ben, ["你", "好cdHallo Schreibzeug"]);
});

test("a word composed while what waited before it is handed over is kept", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  const input = await page.context().newCDPSession(page);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("a");
  // Enter leert das Eingabefeld der Engine; es darf erst kommen, wenn das Wort daraus gelesen ist.
  await page.keyboard.press("Enter");
  await input.send("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  release();
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(false);
  await input.send("Input.insertText", { text: "你" });
  await page.keyboard.type("b");
  await expectText(page, ben, ["a", "你bHallo Schreibzeug"]);
});

test("cutting and pasting are dropped meanwhile, and nothing old gets into the document", async ({
  page,
  browser,
}, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.evaluate(() => navigator.clipboard.writeText("[alt]"));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  const release = await blockEngine(page, ben);
  await page.keyboard.type("ab");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+x");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+v");
  // Ohne den Fokus lehnt der Browser die Zwischenablage ab.
  await page.keyboard.press("Control+f");
  release();
  await expectText(page, ben, ["abHallo Schreibzeug"]);
});

test("copying takes its turn, and pasting works again afterwards", async ({ page, browser }, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.evaluate(() => navigator.clipboard.writeText("[alt]"));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  const release = await blockEngine(page, ben);
  // Erst ohne Auswahl: Das lässt die Zwischenablage, wie sie ist.
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.keyboard.type("ab");
  release();
  await expectText(page, ben, ["abHallo Schreibzeug"]);
  await page.keyboard.press("Control+v");
  await expectText(page, ben, ["ab[alt]Hallo Schreibzeug"]);

  // Mit Auswahl.
  await page.keyboard.press("Enter");
  await page.keyboard.type("cd");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("d");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+v");
  await expectText(page, ben, ["ab[alt]", "cddHallo Schreibzeug"]);
});

test("text typed right after undoing a saved change is kept", async ({ page, browser }, testInfo) => {
  await slowRelay(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.type("abc");
  await expectText(page, ben, ["abcHallo Schreibzeug"]);
  // Erst wenn die Änderung gespeichert ist, muss die Engine für „Rückgängig“ das Relay fragen.
  await page.waitForTimeout(3000);
  await page.keyboard.press("Control+z");
  await page.keyboard.type("xyz", { delay: 60 });
  // Wie viel von „abc“ ein Schritt zurücknimmt, bestimmt die Engine.
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 10_000 })
    .toMatch(/^(ab?)?xyzHallo Schreibzeug$/);
});

/** Hält Nachrichten zwischen dieser Seite und dem Relay je nach Art zurück, bis `release` sie freigibt. */
const holdMessages = async (page: Page) => {
  const held = new Map<string, (() => void)[]>();
  const seen: string[] = [];
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    const pass = (type: string, send: () => void) => {
      const waiting = held.get(type);
      if (waiting) waiting.push(send);
      else send();
    };
    socket.onMessage((message) =>
      pass((JSON.parse(String(message)) as { type: string }).type, () => server.send(message)),
    );
    server.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      seen.push(type);
      pass(type, () => socket.send(message));
    });
  });
  return {
    hold: (type: string) => held.set(type, []),
    waiting: (type: string) => held.get(type)?.length ?? 0,
    release: (type: string) => {
      const messages = held.get(type) ?? [];
      held.delete(type);
      for (const send of messages) send();
    },
    /** Wie oft das Relay dieser Seite so eine Nachricht geschickt hat. */
    seen: (type: string) => seen.filter((each) => each === type).length,
  };
};

test("text after Enter waits for the lock although others' changes arrive before it", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await ben.keyboard.type("B");
  await expect.poll(async () => (await paragraphs(page)).at(-1)).toMatch(/B$/);
  // Annas Engine will speichern; solange fragt sie nach keiner Sperre und übernimmt nichts von Ben. Ihre
  // Frage hängt fest, nicht die Antwort: Mit dem Ja des Relays dürfte Ben nicht mehr speichern (#380).
  relay.hold("isSaveLock");
  relay.hold("getLock");
  await page.keyboard.type("a");
  await expect.poll(() => relay.waiting("isSaveLock")).toBe(1);
  const before = relay.seen("saveChanges");
  await ben.keyboard.type("C");
  await expect.poll(() => relay.seen("saveChanges")).toBeGreaterThan(before);
  await page.keyboard.press("Enter");
  await page.keyboard.type("xy");
  // Bens Zeichen sind schon da. Jetzt fragt sie nach der Sperre; bis zur Antwort speichert sie nicht und
  // übernimmt nichts, sonst ginge das Enter ohne Sperre hinaus (#574).
  relay.release("isSaveLock");
  await expect.poll(() => relay.waiting("getLock")).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  // Bens „C“ ist noch nicht übernommen.
  expect((await paragraphs(page)).at(-1)).toMatch(/B$/);
  await page.keyboard.type("z");
  relay.release("getLock");
  await expect.poll(async () => (await paragraphs(page)).at(-1)).toMatch(/BC$/);
  await expectText(page, ben, ["a", "xyzHallo Schreibzeug"]);
});

test("text typed after undo is kept while the undo waits for the other person's save", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  // Bens Engine lädt dabei die Schriften; fehlten sie noch, bliebe sie nach dem Rückgängig hängen (#497).
  await page.keyboard.type("A");
  await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^A/);
  await ben.keyboard.type("abc");
  await expect.poll(async () => (await paragraphs(page)).at(-1)).toMatch(/abc$/);
  // Erst wenn die Änderung gespeichert ist, muss die Engine für „Rückgängig“ das Relay fragen.
  await ben.waitForTimeout(3000);
  // Anna hat die Speichersperre, ihr Speichern steckt fest: Bens Rückgängig muss warten (#380).
  relay.hold("saveChanges");
  await page.keyboard.type("B");
  await expect.poll(() => relay.waiting("saveChanges")).toBe(1);
  await ben.keyboard.press("Control+z");
  await ben.keyboard.type("xyz", { delay: 60 });
  await ben.waitForTimeout(2000);
  expect((await paragraphs(ben)).at(-1)).toMatch(/abc$/);
  relay.release("saveChanges");
  // Wie viel von „abc“ ein Schritt zurücknimmt, bestimmt die Engine.
  await expect.poll(async () => (await paragraphs(ben)).at(-1)).toMatch(/Text\.(ab?)?xyz$/);
  await expect
    .poll(async () => (await paragraphs(page)).join("|") === (await paragraphs(ben)).join("|"))
    .toBe(true);
  expect((await paragraphs(page))[0]).toMatch(/^AB/);
});

const menuEntry = async (page: Page, menu: string, entry: RegExp) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menu", { name: menu }).getByRole("menuitem", { name: entry }).click();
};

/** Befehle, die die Engine auch ausführt, während sie nichts bearbeiten lässt. */
const MOVING_COMMANDS: { name: string; run: (page: Page) => Promise<void> }[] = [
  { name: "selecting all", run: (page) => page.getByRole("button", { name: "Alles auswählen" }).click() },
  { name: "opening the header", run: (page) => menuEntry(page, "Einfügen", /^Kopfzeile bearbeiten/) },
  { name: "adding a text box", run: (page) => menuEntry(page, "Einfügen", /^Textfeld/) },
];
for (const { name, run } of MOVING_COMMANDS)
  test(`${name} waits for what was typed before`, async ({ page, browser }, testInfo) => {
    await slowRelay(page);
    const { ben } = await openTogether(page, browser, testInfo);
    await page.keyboard.press("Enter");
    await page.keyboard.type("ab");
    await run(page);
    await expectText(page, ben, ["", "abHallo Schreibzeug", "Zweiter Absatz mit kursivem Text."]);
  });

test("going to a comment waits for what was typed before", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Bitte prüfen");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  const quote = page.getByRole("article").getByRole("button").first();
  await expect(quote).toBeVisible();
  await page.getByTestId("engine-frame").click({ position: { x: 500, y: 210 } });
  await page.keyboard.press("Control+Home");
  const release = await blockEngine(page, ben);
  await page.keyboard.type("ab");
  await quote.click();
  release();
  await expectText(page, ben, ["abHallo Schreibzeug", "Zweiter Absatz mit kursivem Text.가"]);
});

/** Anna mit einem Android-Handy, langsamem Relay und dem Cursor am Anfang von hello.docx, Ben am Rechner. */
const openOnPhone = async (browser: Browser, testInfo: TestInfo) => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  await slowRelay(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const at = (y: number) => ({ x: box.x + 150, y: box.y + y });
  const tap = (y: number) => page.touchscreen.tap(at(y).x, at(y).y);
  await tap(30);
  // Zwei Tipps kurz nacheinander nimmt die Engine als Doppeltipp.
  await page.waitForTimeout(1000);
  await page.keyboard.press("Control+Home");
  return { page, ben, at, tap };
};

test("a tap on a phone comes after what was typed before it", async ({ browser }, testInfo) => {
  const { page, ben, tap } = await openOnPhone(browser, testInfo);
  await page.keyboard.press("Enter");
  await page.keyboard.type("ab");
  // In den zweiten Absatz.
  await tap(300);
  await page.waitForTimeout(1500);
  await page.keyboard.press("End");
  await page.keyboard.type("cd");
  await expectText(page, ben, ["", "abHallo Schreibzeug"]);
  await expect.poll(async () => (await paragraphs(page))[2]).toMatch(/^Zweiter Absatz.*cd/);
});

for (const gesture of ["tap", "swipe"])
  test(`the keyboard goes on after a ${gesture} in the middle of a word`, async ({ browser }, testInfo) => {
    const { page, at, tap } = await openOnPhone(browser, testInfo);
    const input = await page.context().newCDPSession(page);
    // Bildschirmtastaturen setzen jedes Wort zusammen; sein Ende erfährt der Browser hier nie.
    await input.send("Input.imeSetComposition", { text: "Ha", selectionStart: 2, selectionEnd: 2 });
    await expect.poll(async () => (await paragraphs(page))[0]).toBe("HaHallo Schreibzeug");
    if (gesture === "tap") await tap(300);
    else {
      await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at(300)] });
      for (const moved of [40, 80, 120]) {
        await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(300 - moved)] });
        await page.waitForTimeout(16);
      }
      await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await page.waitForTimeout(1000);
    await page.keyboard.type("1");
    await page.keyboard.press("Enter");
    await page.keyboard.type("23");
    await expect.poll(async () => (await paragraphs(page)).join("|")).toMatch(/1\|23/);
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

/** Zwei Personen in vortrag.pptx, Annas Cursor im Titel, Bens im Untertitel. */
const openSlides = async (page: Page, browser: Browser, testInfo: TestInfo) => {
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
  return { ben, title: await textBox(page) };
};

test("a presentation keeps the keys as well", async ({ page, browser }, testInfo) => {
  const { ben, title } = await openSlides(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("abx");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("c d");
  expect(await isBlocked(page)).toBe(true);
  release();
  await expect.poll(() => textBox(page)).toBe(`${title}abc d`);
});

test("selecting all in a text box waits for what was typed before", async ({ page, browser }, testInfo) => {
  const { ben, title } = await openSlides(page, browser, testInfo);
  const release = await blockEngine(page, ben);
  await page.keyboard.type("ab");
  await menuEntry(page, "Bearbeiten", /^Alles auswählen/);
  release();
  await expect.poll(() => textBox(page)).toBe(`${title}ab`);
});

test("Enter stays although the other person asked for a lock while the page saved", async ({
  page,
  browser,
}, testInfo) => {
  // Eine langsame Leitung: Ab dem Speichern hält sie an, was diese Seite schickt, bis zur Freigabe.
  const line = { slow: false, held: [] as (() => void)[], got: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (line.held.length || (line.slow && type === "saveChanges"))
        line.held.push(() => server.send(message));
      else server.send(message);
    });
    server.onMessage((message) => {
      if ((JSON.parse(String(message)) as { type: string }).type === "getLock") line.got += 1;
      socket.send(message);
    });
  });
  const { ben } = await openTogether(page, browser, testInfo);
  line.slow = true;
  // Am Anfang geteilt, behält der untere Absatz die Sperre, und dort steht der Cursor
  // (word/Editor/Document.js controller_AddNewParagraph).
  await page.keyboard.press("Enter");
  await expect.poll(() => line.held.length).toBeGreaterThan(0);
  // Bens Frage: Die Antwort nennt alle Sperren, auch Annas, die ihr Speichern gerade zurückgibt.
  const before = line.got;
  await ben.keyboard.press("Enter");
  await expect.poll(() => line.got).toBeGreaterThan(before);
  line.slow = false;
  for (const send of line.held.splice(0)) send();
  await expect.poll(async () => (await paragraphs(ben))[0]).toBe("");
  await page.keyboard.type("B");
  await page.keyboard.press("Enter");
  await page.keyboard.type("C");
  await expectText(page, ben, ["", "B", "CHallo Schreibzeug"]);
});

test("text typed where the other person has just pressed Enter is kept", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  // Beide Engines haben ihre Schriften geladen (#307, #497).
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^a/);
  await ben.keyboard.type("b");
  await expect.poll(async () => (await paragraphs(page)).at(-1)).toMatch(/b$/);
  await page.waitForTimeout(1500);
  // Annas Speichern steckt fest. So lange kann Ben nicht speichern und behält die Sperre des Absatzes.
  relay.hold("saveChanges");
  await page.keyboard.type("c");
  await expect.poll(() => relay.waiting("saveChanges")).toBe(1);
  const before = relay.seen("getLock");
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("End");
  await ben.keyboard.press("Enter");
  await expect.poll(() => relay.seen("getLock")).toBeGreaterThan(before);
  await page.keyboard.type("xyz", { delay: 60 });
  await page.keyboard.press("Backspace");
  relay.release("saveChanges");
  await expect.poll(async () => (await paragraphs(page))[0]).toBe("acxyHallo Schreibzeug");
  await expect.poll(() => paragraphs(ben)).toEqual(await paragraphs(page));
});

test("a refused Enter comes again once the paragraph is free, and nothing before it is lost", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^a/);
  await page.waitForTimeout(1500);
  // Annas Frage nach dem Absatz steckt fest, Ben fragt inzwischen auch und bekommt ihn.
  relay.hold("getLock");
  await page.keyboard.type("bc");
  await page.keyboard.press("Enter");
  await page.keyboard.type("de");
  await expect.poll(() => relay.waiting("getLock")).toBeGreaterThan(0);
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("End");
  await ben.keyboard.press("Enter");
  await ben.waitForTimeout(500);
  relay.release("getLock");
  await expectText(page, ben, ["abc", "deHallo Schreibzeug", ""]);
});

for (const [what, format] of [
  ["makes it bold", (ben: Page) => ben.keyboard.press("Control+b")],
  [
    "changes its font",
    async (ben: Page) => {
      await (await engineFrame(ben)).evaluate(() =>
        (
          window as unknown as { Asc: { editor: { put_TextPrFontName(name: string): void } } }
        ).Asc.editor.put_TextPrFontName("Courier New"),
      );
    },
  ],
] as const) {
  test(`keys pressed while the other person ${what} are kept, on a slow line as well (#610)`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben } = await openTogether(page, browser, testInfo, slowRelay);
    const typing = page.keyboard.type("Heute schreibt Anna einen ganzen Satz. ", { delay: 80 });
    await ben.keyboard.press("Control+a");
    await format(ben);
    await typing;
    await expectText(page, ben, ["Heute schreibt Anna einen ganzen Satz. Hallo Schreibzeug"]);
  });
}

test("a shortcut in a text box waits while the other person formats it, and other keys do not", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben, title } = await openSlides(page, browser, testInfo);
  const lines = async (who: Page) => (await textBox(who))?.split(/[\r\n]+/).map((line) => line.trim());
  // Beide im Titel.
  const frame = ben.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  await ben.bringToFront();
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await expect.poll(() => textBox(ben)).toBe(title);
  await page.bringToFront();
  await page.keyboard.type("x");
  await expect.poll(() => textBox(ben)).toBe(`${title}x`);
  await page.waitForTimeout(1500);
  // Annas Speichern steckt fest; so lange behält Ben die Sperre des Textfelds.
  relay.hold("saveChanges");
  await page.keyboard.type("y");
  await expect.poll(() => relay.waiting("saveChanges")).toBe(1);
  const before = relay.seen("getLock");
  await ben.keyboard.press("Control+a");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.seen("getLock")).toBeGreaterThan(before);
  // Buchstaben und Enter nimmt die Engine hier auch jetzt, „Kursiv“ nicht; dahinter wartet alles.
  await page.keyboard.type("z");
  await page.keyboard.press("Enter");
  await page.keyboard.type("eins");
  await expect.poll(() => lines(page)).toEqual([`${title}xyz`, "eins"]);
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Enter");
  await page.keyboard.type("zwei", { delay: 60 });
  relay.release("saveChanges");
  await expect.poll(() => lines(page)).toEqual([`${title}xyz`, "eins", "zwei"]);
  await expect.poll(() => lines(ben)).toEqual([`${title}xyz`, "eins", "zwei"]);
  const isItalic = (who: Page) =>
    engineFrame(who).then((frame) =>
      frame.evaluate(() => {
        type Logic = { GetCalculatedTextPr(): { Italic?: boolean } };
        const { editor } = (
          window as unknown as { Asc: { editor: { WordControl: { m_oLogicDocument: Logic } } } }
        ).Asc;
        return editor.WordControl.m_oLogicDocument.GetCalculatedTextPr().Italic === true;
      }),
    );
  expect(await isItalic(page)).toBe(true);
});

test("Enter and Backspace keep their place while the other person formats the paragraph (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo, slowRelay);
  const typing = (async () => {
    for (const line of ["abx", "cdx", "efx", "ghx", "ijx"]) {
      await page.keyboard.type(line, { delay: 80 });
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Enter");
    }
  })();
  await ben.keyboard.press("Control+a");
  await ben.keyboard.press("Control+b");
  await typing;
  await expectText(page, ben, ["ab", "cd", "ef", "gh", "ij", "Hallo Schreibzeug"]);
});

test("a lock that stays does not keep the text for ever, and both copies end up the same (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  // Bens Leitung hängt: Die Engine bekommt keine Erlaubnis zu speichern und behält die Sperren.
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Control+a");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  // Solange nichts wartet, kommt man aus dem Absatz hinaus.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("Anna ");
  expect((await paragraphs(page))[0]).toBe("Hallo Schreibzeug");
  // Was wartet, steht noch nicht im Dokument: Bis dahin heißt es nicht „Gespeichert“, und Schließen fragt nach.
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true", {
    timeout: 1_000,
  });
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 20_000 })
    .toBe("Anna Hallo Schreibzeug");
  await page.keyboard.type("hier ");
  await expect.poll(async () => (await paragraphs(page))[0]).toBe("Anna hier Hallo Schreibzeug");
  // Ein Enter braucht die Sperre, die Ben noch hat: Es fällt aus, der Text danach nicht.
  await page.keyboard.press("Enter");
  await page.keyboard.type("und da ");
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 20_000 })
    .toBe("Anna hier und da Hallo Schreibzeug");
  relay.ben?.release("isSaveLock");
  await expectText(page, ben, ["Anna hier und da Hallo Schreibzeug"]);
});

test("Enter after the wait does not split a paragraph the other person has split already (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  // Annas Leitung hängt beim Speichern: So lange übernimmt ihre Engine nichts von Ben.
  relay.hold("isSaveLock");
  await page.keyboard.type("A");
  await expect.poll(() => relay.waiting("isSaveLock"), { timeout: 10_000 }).toBeGreaterThan(0);
  const saved = relay.seen("saveChanges");
  await ben.keyboard.press("Control+Home");
  for (let step = 0; step < 5; step += 1) await ben.keyboard.press("ArrowRight");
  await ben.keyboard.press("Enter");
  await expect.poll(async () => (await paragraphs(ben)).slice(0, 2)).toEqual(["Hallo", " Schreibzeug"]);
  // Bens Teilung ist gespeichert und die Sperre zurück, nur steht beides noch nicht in Annas Kopie.
  await expect.poll(() => relay.seen("saveChanges"), { timeout: 10_000 }).toBeGreaterThan(saved);
  await page.keyboard.type("nna ");
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 20_000 })
    .toBe("Anna Hallo Schreibzeug");
  await page.keyboard.press("Enter");
  relay.release("isSaveLock");
  await expect.poll(async () => (await paragraphs(ben)).join("|"), { timeout: 20_000 }).toContain("Anna");
  await expect.poll(() => paragraphs(ben), { timeout: 20_000 }).toEqual(await paragraphs(page));
  const text = (await paragraphs(page)).join("|");
  expect(text.match(/Schreibzeug/g), text).toHaveLength(1);
});

/** Ben macht alles fett und tippt ein Zeichen, zu dem Annas Engine eine Schrift fehlt. */
const formatWithNewFont = async (ben: Page) => {
  await ben.keyboard.press("Control+a");
  await ben.keyboard.press("Control+b");
  await ben.keyboard.press("ArrowRight");
  await ben.keyboard.type("가");
};

test("undoing a saved change keeps what waits for the other person's paragraph and for fonts (#497, #610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.type("Anna ");
  await expectText(page, ben, ["Anna Hallo Schreibzeug"]);
  await page.waitForTimeout(3_000);
  // Das Zurücknehmen fragt nach dem Speichern und hängt; inzwischen formatiert und speichert Ben.
  relay.hold("isSaveLock");
  await page.keyboard.press("Control+z");
  await expect.poll(() => relay.waiting("isSaveLock"), { timeout: 10_000 }).toBeGreaterThan(0);
  const release = await holdFonts(page);
  const saved = relay.seen("saveChanges");
  await formatWithNewFont(ben);
  await expect.poll(() => relay.seen("saveChanges"), { timeout: 10_000 }).toBeGreaterThan(saved);
  await expect.poll(async () => (await paragraphs(ben)).at(-1)).toMatch(/가$/);
  await page.waitForTimeout(1_500);
  await page.keyboard.type("Neu ");
  relay.release("isSaveLock");
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(true);
  await page.waitForTimeout(500);
  release();
  // Wie viel von „Anna“ ein Schritt zurücknimmt, bestimmt die Engine.
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 20_000 })
    .toMatch(/^(A(nn?a?)?)?Neu Hallo Schreibzeug$/);
  await expect.poll(() => paragraphs(ben), { timeout: 20_000 }).toEqual(await paragraphs(page));
  await page.keyboard.type("weiter ");
  await expect
    .poll(async () => (await paragraphs(ben))[0], { timeout: 20_000 })
    .toContain("Neu weiter Hallo");
});

test("a refused Enter and the undo after it leave what was saved before, while fonts load too (#497, #610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const bens: { relay?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    bens.relay = await holdMessages(each);
  });
  if (!bens.relay) throw new Error("Ben has no relay.");
  await page.keyboard.type("Anna ");
  await expectText(page, ben, ["Anna Hallo Schreibzeug"]);
  await page.waitForTimeout(3_000);
  const release = await holdFonts(page);
  relay.hold("getLock");
  await page.keyboard.press("Enter");
  await expect.poll(() => relay.waiting("getLock")).toBeGreaterThan(0);
  bens.relay.hold("isSaveLock");
  await formatWithNewFont(ben);
  await expect.poll(() => bens.relay?.waiting("isSaveLock"), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Control+z");
  await page.keyboard.type("neu ");
  // Das Relay sagt Annas Enter ab; danach kommen Bens Änderungen, für die eine Schrift fehlt.
  relay.release("getLock");
  await page.waitForTimeout(1_000);
  bens.relay.release("isSaveLock");
  await expect.poll(() => isBlocked(page), { intervals: [50] }).toBe(true);
  await page.waitForTimeout(500);
  release();
  await expect
    .poll(async () => (await paragraphs(page))[0], { timeout: 20_000 })
    .toBe("Anna neu Hallo Schreibzeug");
  await expect.poll(() => paragraphs(ben), { timeout: 20_000 }).toEqual(await paragraphs(page));
});

test("at the end of a paragraph the other person formats, Enter goes through and Shift+Enter waits (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  // Ben formatiert nur den ersten Absatz und kann noch nicht speichern.
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("Shift+End");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("neu");
  await expect.poll(async () => (await paragraphs(page)).slice(0, 2)).toEqual(["Hallo Schreibzeug", "neu"]);
  // Umschalt+Enter bricht nur die Zeile um und braucht die Sperre auch am Ende.
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Zeile");
  await page.waitForTimeout(500);
  expect((await paragraphs(page)).slice(0, 2)).toEqual(["Hallo Schreibzeug", "neu"]);
  relay.ben?.release("isSaveLock");
  await expect.poll(async () => (await paragraphs(page))[0]).toMatch(/^Hallo Schreibzeug\sZeile$/);
  await expect.poll(() => paragraphs(ben)).toEqual(await paragraphs(page));
});

test("Backspace waits for the paragraph before it that the other person formats (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("Shift+End");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("neu");
  await expect.poll(async () => (await paragraphs(page)).slice(0, 2)).toEqual(["Hallo Schreibzeug", "neu"]);
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("X");
  expect((await paragraphs(page)).slice(0, 2)).toEqual(["Hallo Schreibzeug", "neu"]);
  relay.ben?.release("isSaveLock");
  await expectText(page, ben, ["Hallo SchreibzeugXneu"]);
});

test("a paragraph the other person deletes is not joined with the next one while their lock stays (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  // Ben formatiert den ersten Absatz und löscht ihn dann; seine Leitung hängt.
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("Shift+End");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await ben.keyboard.press("Delete");
  await page.keyboard.press("End");
  await page.keyboard.type("X");
  await expect.poll(async () => (await paragraphs(page))[0], { timeout: 20_000 }).toBe("Hallo SchreibzeugX");
  // Entf verbände die beiden Absätze, und die Kopien blieben verschieden.
  await page.keyboard.press("Delete");
  // Ebenso Text, der eine Auswahl über beide ersetzt: Er kommt stattdessen dazu.
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.type("Y");
  const both = async (who: Page) => (await paragraphs(who)).join("|");
  await expect.poll(() => both(page), { timeout: 20_000 }).toContain("Y");
  expect((await both(page)).replace("Y", "")).toBe("Hallo SchreibzeugX|Zweiter Absatz mit kursivem Text.");
  relay.ben?.release("isSaveLock");
  await expect.poll(() => both(ben), { timeout: 30_000 }).toMatch(/Zweiter Absatz/);
  await expect.poll(() => paragraphs(ben), { timeout: 30_000 }).toEqual(await paragraphs(page));
});

test("Delete in the last paragraph does not remove what the other person writes there meanwhile (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await paragraphs(ben)).at(-1)).toBe("");
  await page.waitForTimeout(1500);
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Control+End");
  await ben.keyboard.press("Control+e");
  await ben.keyboard.type("Ben");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await page.keyboard.press("Delete");
  // Bis die Frist um ist; ohne Text danach zeigt es nichts an.
  await page.waitForTimeout(11_000);
  relay.ben?.release("isSaveLock");
  await expect.poll(async () => (await paragraphs(page)).at(-1)).toBe("Ben");
  await expect.poll(() => paragraphs(ben)).toEqual(await paragraphs(page));
});

test("what was typed before a refused Enter stays when a save was already asked for", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben } = await openTogether(page, browser, testInfo);
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^a/);
  await page.waitForTimeout(1500);
  // Annas Engine will speichern und fragt deshalb erst danach nach dem Absatz; Ben bekommt ihn vorher.
  relay.hold("isSaveLock");
  await page.keyboard.type("bc");
  await expect.poll(() => relay.waiting("isSaveLock")).toBe(1);
  await page.keyboard.press("Enter");
  await page.keyboard.type("de");
  relay.hold("saveLock");
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("End");
  relay.hold("getLock");
  const before = relay.waiting("getLock");
  await ben.keyboard.press("Enter");
  await expect.poll(() => relay.waiting("getLock")).toBeGreaterThan(before);
  relay.release("isSaveLock");
  await expect.poll(() => relay.waiting("saveLock")).toBe(1);
  relay.release("saveLock");
  await page.waitForTimeout(300);
  relay.release("getLock");
  await expectText(page, ben, ["abc", "deHallo Schreibzeug", ""]);
});

for (const [what, line, asBen] of [
  ["a web address", " www.example.com", ["Control+Home", "Shift+End", "Control+b"]],
  ["a word that gets a capital", null, ["Control+Home", "ArrowDown", "Control+e"]],
] as const)
  test(`a refused Enter after ${what} comes only once`, async ({ page, browser }, testInfo) => {
    const relay = await holdMessages(page);
    const { ben } = await openTogether(page, browser, testInfo);
    await page.keyboard.type("a");
    await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^a/);
    await page.keyboard.press("End");
    if (line) await page.keyboard.type(line);
    else await page.keyboard.press("Enter");
    await expect.poll(() => paragraphs(ben)).toEqual(await paragraphs(page));
    await page.waitForTimeout(1500);
    // Annas Frage steckt fest, Ben bekommt den Absatz. Mit dem Enter kam die Autokorrektur als zweiter Schritt.
    relay.hold("getLock");
    if (!line) await page.keyboard.type("hallo");
    await page.keyboard.press("Enter");
    await page.keyboard.type("neu");
    await expect.poll(() => relay.waiting("getLock")).toBeGreaterThan(0);
    for (const key of asBen) await ben.keyboard.press(key);
    await ben.waitForTimeout(500);
    relay.release("getLock");
    const lines = async () => (await paragraphs(page)).join("|").toLowerCase();
    await expect.poll(lines).toContain("neu");
    expect(await lines()).toContain(line ? "www.example.com|neu|" : "|hallo|neu|");
  });

type WordParagraph = {
  GetText(): string;
  Document_SetThisElementCurrent(updates: boolean): void;
  MoveCursorToStartPos(): void;
};
/** Die Absätze der Kopf-/Fußzeile mit dem Cursor oder des ersten Textfelds; `enter` setzt den Cursor hinein. */
const partOf = async (page: Page, part: "header" | "box", enter = false): Promise<string[]> =>
  (await engineFrame(page)).evaluate(
    ([where, into]) => {
      type Content = { Content: WordParagraph[] };
      type Logic = {
        HdrFtr: { CurHdrFtr: { Content: Content } | null };
        GetAllDrawingObjects(): { GraphicObj: { getDocContent(): Content } }[];
      };
      const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
      const logic = editor.WordControl.m_oLogicDocument;
      const content =
        where === "header"
          ? logic.HdrFtr.CurHdrFtr?.Content
          : logic.GetAllDrawingObjects()[0]?.GraphicObj.getDocContent();
      const lines = content?.Content ?? [];
      if (into) {
        lines[0]?.Document_SetThisElementCurrent(true);
        lines[0]?.MoveCursorToStartPos();
      }
      return lines.map((each) => each.GetText().trim().toLowerCase());
    },
    [part, enter] as const,
  );

for (const { name, annas, bens, part, before, press, after } of [
  {
    name: "text in another paragraph of the header",
    annas: /^Kopfzeile bearbeiten/,
    bens: /^Kopfzeile bearbeiten/,
    part: "header",
    before: ["eins", "zwei"],
    press: "",
    after: ["eins", "zweixy"],
  },
  {
    name: "Enter at the end of the header",
    annas: /^Kopfzeile bearbeiten/,
    bens: /^Kopfzeile bearbeiten/,
    part: "header",
    before: ["eins"],
    press: "Enter",
    after: ["eins", "xy"],
  },
  {
    name: "text in the footer",
    annas: /^Fußzeile bearbeiten/,
    bens: /^Kopfzeile bearbeiten/,
    part: "header",
    before: ["eins"],
    press: "",
    after: ["einsxy"],
  },
  {
    name: "text in another paragraph of a text box",
    annas: /^Textfeld/,
    bens: null,
    part: "box",
    before: ["eins", "zwei"],
    press: "",
    after: ["eins", "zweixy"],
  },
] as const)
  test(`${name} waits while the other person formats there`, async ({ page, browser }, testInfo) => {
    const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
    const { ben } = await openTogether(page, browser, testInfo, async (each) => {
      relay.ben = await holdMessages(each);
    });
    await menuEntry(page, "Einfügen", annas);
    await page.waitForTimeout(500);
    if (part === "box") await page.keyboard.press("Control+a");
    await page.keyboard.type("eins");
    if (before.length > 1) {
      await page.keyboard.press("Enter");
      await page.keyboard.type("zwei");
    }
    await expect.poll(() => partOf(page, part)).toEqual(before);
    await page.waitForTimeout(2500);
    await ben.bringToFront();
    if (bens) await menuEntry(ben, "Einfügen", bens);
    if (bens && annas.source !== bens.source) await ben.keyboard.type("Kopf");
    else await expect.poll(() => partOf(ben, part, part === "box")).toEqual(before);
    await ben.waitForTimeout(2500);
    relay.ben?.hold("isSaveLock");
    for (const key of ["Home", "Control+Home", "Shift+End", "Control+b"])
      if (part !== "box" || key !== "Control+Home") await ben.keyboard.press(key);
    await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
    await page.bringToFront();
    if (press) await page.keyboard.press(press);
    await page.keyboard.type("xy", { delay: 60 });
    await page.waitForTimeout(500);
    relay.ben?.release("isSaveLock");
    await expect.poll(() => partOf(page, part)).toEqual(after);
  });

test("text for a selection in a text box stays in the box once the wait is over (#610)", async ({
  page,
  browser,
}, testInfo) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  await menuEntry(page, "Einfügen", /^Textfeld/);
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("eins");
  await page.waitForTimeout(2500);
  await expect.poll(() => partOf(ben, "box", true)).toEqual(["eins"]);
  relay.ben?.hold("isSaveLock");
  await ben.keyboard.press("Shift+End");
  await ben.keyboard.press("Control+b");
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.type("neu");
  await expect.poll(async () => (await partOf(page, "box"))[0], { timeout: 20_000 }).toMatch(/neu/);
  expect((await partOf(page, "box"))[0]?.replace("neu", "")).toBe("eins");
  relay.ben?.release("isSaveLock");
  await expect.poll(() => partOf(ben, "box")).toEqual(await partOf(page, "box"));
});

/** Ben formatiert den ersten Absatz und kann noch nicht speichern: Er gehört ihm, bis `free` läuft. */
const takenByBen = async (
  page: Page,
  ...[browser, testInfo]: [Parameters<typeof openTogether>[1], Parameters<typeof openTogether>[2]]
) => {
  const relay: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const { ben } = await openTogether(page, browser, testInfo, async (each) => {
    relay.ben = await holdMessages(each);
  });
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0]).toMatch(/^a/);
  await page.waitForTimeout(1500);
  relay.ben?.hold("isSaveLock");
  for (const key of ["Control+Home", "Shift+End", "Control+b"]) await ben.keyboard.press(key);
  await expect.poll(() => relay.ben?.waiting("isSaveLock")).toBeGreaterThan(0);
  await page.bringToFront();
  return { ben, free: () => relay.ben?.release("isSaveLock") };
};

test("a non-breaking space is the first thing typed where the other person formats", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, free } = await takenByBen(page, browser, testInfo);
  await page.keyboard.press("Control+Shift+Space");
  await page.keyboard.type("m");
  await page.waitForTimeout(300);
  free();
  await expectText(page, ben, ["a\u00a0mHallo Schreibzeug"]);
});

test("the undo button takes back the text that waits, nothing older", async ({ page, browser }, testInfo) => {
  const { ben, free } = await takenByBen(page, browser, testInfo);
  await page.keyboard.type("xyz", { delay: 60 });
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await page.waitForTimeout(500);
  free();
  await expectText(page, ben, ["aHallo Schreibzeug"]);
});
