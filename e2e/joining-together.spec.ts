import { expect, type Page } from "@playwright/test";
import { storedXml } from "./app";
import { paragraphTexts } from "./docx";
import { countSaves, engineFrame, expectFailed } from "./engine-failure";
import { test } from "./test";
import { holdMessages, openTogether, paragraphs, slowRelay } from "./typing-together";

/*
 * Zwei Personen nehmen im selben Moment Absätze weg oder verbinden sie (#658). hello.docx hat zwei:
 * „Hallo Schreibzeug“ und „Zweiter Absatz mit kursivem Text.“
 */

const SECOND = "Zweiter Absatz mit kursivem Text.";

/** So lange dauert es höchstens, bis beide Kopien wieder gleich sind, auch mit langsamer Verbindung. */
const SETTLED = { timeout: 30_000 };

type Opened = Awaited<ReturnType<typeof openTogether>>;

/** Beide Engines haben ihre Schriften und nichts mehr zu senden. */
const settle = async (page: Page, ben: Page) => {
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0], SETTLED).toMatch(/^a/);
  await page.waitForTimeout(2000);
};

const selectFirst = async (who: Page) => {
  await who.keyboard.press("Control+Home");
  await who.keyboard.press("Shift+End");
};

/** Beide schreiben weiter; danach steht bei beiden und in der Datei derselbe Text. */
const expectBothGoOn = async (page: Page, { ben, fileId }: Opened) => {
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Anna.");
  await expect.poll(async () => (await paragraphs(ben)).join("|"), SETTLED).toContain("Anna.");
  await ben.keyboard.press("Control+End");
  await ben.keyboard.type(" Ben.");
  await expect.poll(async () => (await paragraphs(page)).join("|"), SETTLED).toContain("Ben.");
  expect(await paragraphs(ben)).toEqual(await paragraphs(page));
  const filled = (await paragraphs(page)).filter((text) => text.length > 0);
  await expect.poll(async () => paragraphTexts(await storedXml(page, fileId)), SETTLED).toEqual(filled);
};

const expectText = async (page: Page, ben: Page, text: RegExp) => {
  await expect.poll(async () => (await paragraphs(page)).join("|"), SETTLED).toMatch(text);
  await expect.poll(async () => (await paragraphs(ben)).join("|"), SETTLED).toMatch(text);
  // Käme eine abgelehnte Taste noch einmal, änderte sie erst jetzt etwas.
  await page.waitForTimeout(3000);
  expect((await paragraphs(page)).join("|")).toMatch(text);
  expect(await paragraphs(ben)).toEqual(await paragraphs(page));
};

for (const [line, prepare] of [
  ["", undefined],
  [" on a slow line", slowRelay],
] as const) {
  test(`deleting a paragraph while the other person joins it keeps the next one${line} (#658)`, async ({
    page,
    browser,
  }, testInfo) => {
    await prepare?.(page);
    const opened = await openTogether(page, browser, testInfo, prepare);
    const { ben } = opened;
    await settle(page, ben);
    await selectFirst(ben);
    await page.keyboard.press("End");
    await Promise.all([ben.keyboard.press("Delete"), page.keyboard.press("Delete")]);
    await expectText(page, ben, new RegExp(`^${SECOND}$`));
    await expectBothGoOn(page, opened);
  });
}

test("Backspace at the start of a paragraph while the other person deletes the one before keeps it (#658)", async ({
  page,
  browser,
}, testInfo) => {
  const opened = await openTogether(page, browser, testInfo);
  const { ben } = opened;
  await settle(page, ben);
  await selectFirst(ben);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  await Promise.all([ben.keyboard.press("Delete"), page.keyboard.press("Backspace")]);
  await expectText(page, ben, new RegExp(`^${SECOND}$`));
  await expectBothGoOn(page, opened);
});

/** Bens Auswahl: von „Schreibzeug“ bis hinter „Zweiter“. */
const selectAcross = async (ben: Page) => {
  await ben.keyboard.press("Control+Home");
  await ben.keyboard.press("Control+ArrowRight");
  await ben.keyboard.press("Control+Shift+ArrowDown");
  await ben.keyboard.press("Control+Shift+ArrowRight");
};

/** Was in einer Seite ausgewählt ist (word/Editor/Document.js GetSelectedText); nur für Tests. */
const selectedText = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Logic = { GetSelectedText(isClear: boolean): string };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    return editor.WordControl.m_oLogicDocument.GetSelectedText(false).replace(/\s+/g, " ").trim();
  });

for (const first of ["joins", "deletes"] as const) {
  test(`only what was selected goes when the other person ${first} the two paragraphs first (#658)`, async ({
    page,
    browser,
  }, testInfo) => {
    const relays: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
    const anna = await holdMessages(page);
    const opened = await openTogether(page, browser, testInfo, async (each) => {
      relays.ben = await holdMessages(each);
    });
    const { ben } = opened;
    await settle(page, ben);
    await selectAcross(ben);
    expect(await selectedText(ben)).toBe("Schreibzeug Zweiter");
    await page.keyboard.press("End");
    // Wer als Zweites fragt, erfährt erst mit der Antwort von der Änderung davor.
    const late = first === "joins" ? relays.ben : anna;
    late?.hold("sent getLock");
    await Promise.all([ben.keyboard.press("Delete"), page.keyboard.press("Delete")]);
    await expect.poll(() => late?.waiting("sent getLock")).toBe(1);
    await ben.keyboard.type("X");
    await expect.poll(() => late?.seen("releaseLock") || late?.seen("saveChanges"), SETTLED).toBeTruthy();
    await page.waitForTimeout(2000);
    late?.release("sent getLock");
    // Nach dem Verbinden reicht Bens Auswahl bis ans Ende: Sein Entf fällt dann aus, und „X“ ersetzt nichts.
    await expectText(
      page,
      ben,
      first === "joins"
        ? /^(?=.*X)aHalloX? X?SchreibzeugX?Zweiter Absatz mit kursivem Text\.X?$/
        : /^aHallo X\|?Absatz mit kursivem Text\.$/,
    );
    await expectBothGoOn(page, opened);
  });
}

test("a join asked for after the other person's deletion was saved waits for it and joins nothing else (#658)", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const opened = await openTogether(page, browser, testInfo);
  const { ben } = opened;
  await settle(page, ben);
  await page.keyboard.press("End");
  await selectFirst(ben);
  // Annas Entf kommt erst beim Relay an, wenn Ben gespeichert hat und seine Sperre schon wieder frei ist.
  relay.hold("sent getLock");
  await page.keyboard.press("Delete");
  await expect.poll(() => relay.waiting("sent getLock")).toBe(1);
  const before = relay.seen("saveChanges");
  await ben.keyboard.press("Delete");
  await expect.poll(() => relay.seen("saveChanges"), SETTLED).toBeGreaterThan(before);
  relay.release("sent getLock");
  await expectText(page, ben, new RegExp(`^${SECOND}$`));
  await expectBothGoOn(page, opened);
});

test("a refused join keeps no paragraph locked and comes again when the other person changed nothing (#658)", async ({
  page,
  browser,
}, testInfo) => {
  const relays: { ben?: Awaited<ReturnType<typeof holdMessages>> } = {};
  const anna = await holdMessages(page);
  const opened = await openTogether(page, browser, testInfo, async (each) => {
    relays.ben = await holdMessages(each);
  });
  const { ben } = opened;
  await settle(page, ben);
  await page.keyboard.press("End");
  // Bens Entf am Ende des Dokuments bekommt den zweiten Absatz, ändert nichts und gibt ihn ohne Speichern zurück.
  anna.hold("sent getLock");
  relays.ben?.hold("sent unLockDocument");
  await page.keyboard.press("Delete");
  await expect.poll(() => anna.waiting("sent getLock")).toBe(1);
  await ben.keyboard.press("Delete");
  await expect.poll(() => relays.ben?.waiting("sent unLockDocument"), SETTLED).toBeGreaterThan(0);
  anna.release("sent getLock");
  await page.waitForTimeout(1500);
  relays.ben?.release("sent unLockDocument");
  await expectText(page, ben, new RegExp(`^aHallo Schreibzeug${SECOND}$`));
  await expectBothGoOn(page, opened);
});

test("undo brings back what two people deleted and joined at once (#658)", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(page, browser, testInfo);
  await settle(page, ben);
  await selectFirst(ben);
  await page.keyboard.press("End");
  await Promise.all([ben.keyboard.press("Delete"), page.keyboard.press("Delete")]);
  await expectText(page, ben, new RegExp(`^${SECOND}$`));
  await ben.keyboard.press("Control+z");
  await expectText(page, ben, new RegExp(`^aHallo Schreibzeug\\|?${SECOND}$`));
});

test("an engine that fails while it applies the other person's changes says so and saves nothing (#658)", async ({
  page,
  browser,
}, testInfo) => {
  const relay = await holdMessages(page);
  const { ben, fileId } = await openTogether(page, browser, testInfo);
  await settle(page, ben);
  const stored = async () => paragraphTexts(await storedXml(ben, fileId)).join("|");
  await expect.poll(stored, SETTLED).toContain("aHallo");
  // Wie im Fehlerfall: Beim Übernehmen verliert die Engine alle Absätze und wirft.
  await (await engineFrame(page)).evaluate(() => {
    type Editing = { Apply_OtherChanges(): void };
    const { AscCommon, editor } = window as unknown as {
      AscCommon: { CollaborativeEditing: Editing };
      editor: { WordControl: { m_oLogicDocument: { Content: unknown[] } } };
    };
    AscCommon.CollaborativeEditing.Apply_OtherChanges = () => {
      editor.WordControl.m_oLogicDocument.Content.length = 0;
      throw new Error("Absichtlicher Fehler (E2E)");
    };
  });
  const saves = countSaves(page);
  // Annas Engine übernimmt Bens Änderung erst mit dem Ja des Relays zu ihrem eigenen Speichern.
  relay.hold("isSaveLock");
  await page.keyboard.type("b");
  await expect.poll(() => relay.waiting("isSaveLock")).toBe(1);
  const before = relay.seen("saveChanges");
  await ben.keyboard.type("Ben");
  await expect.poll(() => relay.seen("saveChanges"), SETTLED).toBeGreaterThan(before);
  relay.release("isSaveLock");
  await expectFailed(page);
  await page.keyboard.press("Control+s");
  await expect.poll(stored, SETTLED).toMatch(/aHallo.*Ben$/);
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(2000);
  expect(saves).toEqual([]);
  expect(await stored()).toMatch(/aHallo.*Ben$/);
});
