import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, save, storedDocx } from "./app";
import { canUndo } from "./comments-together";
import { paragraphTexts, partXml } from "./docx";
import { test } from "./test";
import { openTogether, paragraphs, slowBothWays } from "./typing-together";

/*
 * Zwei Personen kommentieren im selben Absatz von hello.docx (#502). Für die Marken teilt die Engine den Lauf;
 * teilten beide zugleich, stand der Text danach doppelt da.
 */

const TEXT = "Hallo Schreibzeug";
const SETTLED = { timeout: 30_000 };

const field = (page: Page) => page.getByRole("textbox", { name: "Kommentar zur Auswahl" });
const cards = (page: Page) => page.getByRole("complementary", { name: "Kommentare" }).getByRole("article");

const intoText = (page: Page) => page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });

/** Beginnt einen Kommentar auf „Hallo“ oder „Schreibzeug“. */
const begin = async (page: Page, word: "Hallo" | "Schreibzeug", text: string) => {
  await page.bringToFront();
  await intoText(page);
  await page.keyboard.press("Control+Home");
  if (word === "Schreibzeug") await page.keyboard.press("End");
  for (const _ of "zw") await page.keyboard.press(word === "Hallo" ? "ArrowRight" : "ArrowLeft");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
  await field(page).fill(text);
};

const submit = (page: Page) => page.getByRole("button", { name: "Kommentieren", exact: true }).click();

const undo = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig" }).click();
};

/** Worauf jeder Kommentar in der Datei steht. */
const storedPlaces = (docx: Uint8Array) => {
  const xml = partXml(docx, "word/document.xml");
  return Object.fromEntries(
    partXml(docx, "word/comments.xml")
      .split("<w:comment ")
      .slice(1)
      .map((comment) => {
        const id = comment.match(/w:id="(\d+)"/)?.[1];
        const [, place = ""] = xml.split(new RegExp(`<w:comment(?:RangeStart|RangeEnd) w:id="${id}"[^>]*>`));
        const textOf = (part: string) =>
          [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)].map(([, t]) => t).join("");
        return [textOf(comment), textOf(place)];
      }),
  );
};

const together = async (page: Page, browser: Browser, testInfo: TestInfo, delay = 0) => {
  const slow = slowBothWays(delay);
  await slow(page);
  const errors = [collectErrors(page)];
  const { ben, fileId } = await openTogether(page, browser, testInfo, async (each) => {
    errors.push(collectErrors(each));
    await slow(each);
  });
  for (const each of [page, ben]) await each.getByRole("button", { name: "Kommentare", exact: true }).click();
  /** Bei beiden und in der Datei steht dieser Text mit diesen Kommentaren, auch etwas später noch. */
  const expectForAll = async (text: string, places: Record<string, string>) => {
    const count = Object.keys(places).length;
    for (const each of [page, ben]) await expect(cards(each)).toHaveCount(count, SETTLED);
    await page.waitForTimeout(1500 + 4 * delay);
    for (const each of [page, ben]) expect((await paragraphs(each))[0]).toBe(text);
    expect(await paragraphs(ben)).toEqual(await paragraphs(page));
    await page.bringToFront();
    await save(page);
    const docx = await storedDocx(page, fileId);
    expect(paragraphTexts(partXml(docx, "word/document.xml"))[0]).toBe(text);
    if (count > 0) expect(storedPlaces(docx)).toEqual(places);
    expect(errors.flat().filter((line) => line.includes("[engine]"))).toEqual([]);
  };
  return { ben, fileId, expectForAll };
};

for (const delay of [0, 300])
  for (const [words, bens] of [
    ["the same word", "Hallo"],
    ["two words", "Schreibzeug"],
  ] as const)
    for (const first of ["Anna", "Ben"] as const)
      test(`two people commenting on ${words} at once, ${delay} ms away, keep the text, and ${first} undoes first (#502)`, async ({
        page,
        browser,
      }, testInfo) => {
        test.slow();
        const { ben, expectForAll } = await together(page, browser, testInfo, delay);
        await begin(ben, bens, "Von Ben");
        await begin(page, "Hallo", "Von Anna");
        await Promise.all([submit(page), submit(ben)]);
        await expectForAll(TEXT, { "Von Anna": "Hallo", "Von Ben": bens });
        await undo(first === "Anna" ? page : ben);
        await expectForAll(TEXT, first === "Anna" ? { "Von Ben": bens } : { "Von Anna": "Hallo" });
        await undo(first === "Anna" ? ben : page);
        await expectForAll(TEXT, {});
      });

test("undoing a comment keeps what the other person wrote and commented there since (#502)", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const { ben, expectForAll } = await together(page, browser, testInfo);
  await begin(page, "Hallo", "Von Anna");
  await submit(page);
  await expect(cards(ben)).toHaveCount(1);
  await begin(ben, "Schreibzeug", "Von Ben");
  await submit(ben);
  await expect(cards(page)).toHaveCount(2);
  // Am Ende des eigenen Kommentars, noch darin.
  await ben.keyboard.type("!");
  await expect.poll(async () => (await paragraphs(page))[0]).toBe(`${TEXT}!`);
  await undo(page);
  await expectForAll(`${TEXT}!`, { "Von Ben": "Schreibzeug!" });
});

// Enter vor oder hinter dem Wort teilt den Lauf, ohne etwas herauszunehmen, und nimmt den nächsten aus dem Absatz.
for (const [edge, word, steps] of [
  ["before", "Schreibzeug", "Hallo ".length],
  ["behind", "Hallo", "Hallo".length],
] as const)
  test(`undoing a comment keeps the text once after the other person pressed Enter ${edge} it (#502)`, async ({
    page,
    browser,
  }, testInfo) => {
    test.slow();
    const { ben } = await together(page, browser, testInfo);
    await begin(page, word, "Von Anna");
    await submit(page);
    await expect(cards(ben)).toHaveCount(1);
    await ben.bringToFront();
    await intoText(ben);
    await ben.keyboard.press("Control+Home");
    for (const _ of Array.from({ length: steps })) await ben.keyboard.press("ArrowRight");
    await ben.keyboard.press("Enter");
    await expect.poll(async () => (await paragraphs(page))[0]).toBe("Hallo");
    const split = await paragraphs(page);
    await undo(page);
    await expect(cards(ben)).toHaveCount(0, SETTLED);
    await page.waitForTimeout(1500);
    for (const each of [page, ben]) expect(await paragraphs(each)).toEqual(split);
  });

test("undoing a comment leaves only the word bold that the other person made bold (#502)", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const { ben, fileId, expectForAll } = await together(page, browser, testInfo);
  await begin(page, "Hallo", "Von Anna");
  await submit(page);
  await expect(cards(ben)).toHaveCount(1);
  await ben.bringToFront();
  await intoText(ben);
  await ben.keyboard.press("Control+Home");
  for (const _ of "Hallo") await ben.keyboard.press("Shift+ArrowRight");
  await ben.keyboard.press("Control+b");
  await expectForAll(TEXT, { "Von Anna": "Hallo" });
  await undo(page);
  await expectForAll(TEXT, {});
  const [first = ""] = partXml(await storedDocx(page, fileId), "word/document.xml").split("</w:p>");
  const bold = first.split("<w:r>").filter((run) => /<w:b ?\/>/.test(run));
  expect(bold.join("")).toContain(">Hallo<");
  expect(bold.join("")).not.toContain("Schreibzeug");
});

test("undoing a comment and the text typed before it takes back both when nobody else wrote there (#502)", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const { ben, expectForAll } = await together(page, browser, testInfo);
  await page.bringToFront();
  await intoText(page);
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Ach ");
  await expect.poll(async () => (await paragraphs(ben))[0]).toBe(`Ach ${TEXT}`);
  await page.waitForTimeout(2000);
  await begin(page, "Schreibzeug", "Von Anna");
  await submit(page);
  await expectForAll(`Ach ${TEXT}`, { "Von Anna": "Schreibzeug" });
  await undo(page);
  await expectForAll(`Ach ${TEXT}`, {});
  await undo(page);
  // Wie viel von „Ach “ ein Schritt zurücknimmt, bestimmt die Engine.
  await expect.poll(async () => (await paragraphs(ben))[0]?.length).toBeLessThan(`Ach ${TEXT}`.length);
});

test("what is typed and clicked while a comment waits comes after it (#502)", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const { ben, expectForAll } = await together(page, browser, testInfo, 300);
  // Annas Engine nimmt wieder alles an, seit Ben dabei ist.
  await page.bringToFront();
  await intoText(page);
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("a");
  await expect.poll(async () => (await paragraphs(ben))[0]).toBe(`a${TEXT}`);
  await begin(page, "Hallo", "Von Anna");
  await submit(page);
  await expect(page.getByRole("button", { name: "Kommentieren", exact: true })).toBeDisabled();
  await intoText(page);
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("X");
  await expectForAll(`Xa${TEXT}`, { "Von Anna": "aHallo" });
});
