import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openDocument, openOwnFolder, save, upload } from "./app";
import { goTo } from "./sheet";
import { test } from "./test";

/** Zwei Personen kommentieren im selben Moment dieselbe leere Zelle (#566). */

const card = (page: Page) => page.getByRole("complementary").getByRole("article");
const texts = (page: Page) => card(page).locator("p");
const field = (page: Page) => page.getByRole("textbox", { name: "Kommentar zur Zelle" });

const write = async (page: Page, cell: string, text: string) => {
  await page.bringToFront();
  await goTo(page, cell);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await field(page).fill(text);
};
const send = (page: Page) => page.getByRole("button", { name: "Kommentieren", exact: true }).click();

const openTogether = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const errors = collectErrors(anna);
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(anna, "preise.xlsx", errors);
  const { page: ben, errors: bens } = await openAs(browser, anna.url(), testInfo);
  return { ben, errors, bens };
};

/** Beide sehen dieselben Kommentare, und nach Speichern und Öffnen steht dasselbe da. */
const expectForAll = async (anna: Page, ben: Page, saves: Page, comments: number, expected: string[]) => {
  const shown = async (page: Page) => ({
    comments: await card(page).count(),
    texts: (await texts(page).allTextContents()).sort(),
  });
  for (const page of [anna, ben])
    await expect.poll(() => shown(page)).toEqual({ comments, texts: expected.toSorted() });
  // Verschiedene Kommentare stehen je nach Person in anderer Reihenfolge, die Antworten an einem nicht.
  if (comments === 1) expect(await texts(ben).allTextContents()).toEqual(await texts(anna).allTextContents());
  await saves.bringToFront();
  await save(saves);
  const url = anna.url();
  for (const page of [anna, ben]) await page.goto("/");
  await anna.goto(url);
  await expectEditorReady(anna, collectErrors(anna));
  await anna.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect.poll(() => shown(anna)).toEqual({ comments, texts: expected.toSorted() });
};

for (const who of ["Anna", "Ben"])
  test(`two comments on one cell at the same moment both reach the file when ${who} saves`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { ben, errors, bens } = await openTogether(anna, browser, testInfo);
    await write(anna, "B2", "Von Anna");
    await write(ben, "B2", "Von Ben");
    await Promise.all([send(anna), send(ben)]);
    await expectForAll(anna, ben, who === "Anna" ? anna : ben, 1, ["Von Anna", "Von Ben"]);
    expect([...errors, ...bens].filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("two comments on different cells at the same moment stay two", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(anna, browser, testInfo);
  await write(anna, "B2", "Von Anna");
  await write(ben, "B3", "Von Ben");
  await Promise.all([send(anna), send(ben)]);
  await expectForAll(anna, ben, anna, 2, ["Von Anna", "Von Ben"]);
});

/** Hält Antworten des Relays auf Sperranfragen dieser Seite `delay` ms zurück, ohne Angabe für immer. */
const holdLocks = (page: Page, delay?: number) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (!message.toString().includes('"getLock"')) socket.send(message);
      else if (delay !== undefined) setTimeout(() => socket.send(message), delay);
    });
  });

for (const [name, delay] of [
  ["never", undefined],
  ["late", 3_000],
] as const)
  test(`a comment is there at once and only once when the relay answers its lock ${name}`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    await holdLocks(anna, delay);
    const { ben } = await openTogether(anna, browser, testInfo);
    await write(anna, "B2", "Von Anna");
    await send(anna);
    await expect(texts(anna)).toHaveText(["Von Anna"], { timeout: 2_000 });
    // Noch einmal auf derselben Zelle: Dort steht schon einer.
    await write(anna, "B2", "Noch einmal");
    await send(anna);
    await anna.waitForTimeout(delay ?? 0);
    await ben.getByRole("button", { name: "Kommentare", exact: true }).click();
    await expectForAll(anna, ben, anna, 1, ["Von Anna"]);
  });

/** Eine langsame Leitung: Anfragen dieser Seite ans Relay und dessen Antworten brauchen je 150 ms. */
const slowDown = (page: Page) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => void setTimeout(() => server.send(message), 150));
    server.onMessage((message) => void setTimeout(() => socket.send(message), 150));
  });

// Dann sendet die Engine schon, während sie die Schrift noch lädt (cell/api.js _onSaveCallbackInner).
test("both comments stay when the first one comes with a font not loaded yet", async ({
  page: anna,
  browser,
}, testInfo) => {
  await slowDown(anna);
  const { ben } = await openTogether(anna, browser, testInfo);
  await write(anna, "B2", "Von Anna");
  await write(ben, "B2", "Von Ben");
  const frame = await (await ben.getByTestId("engine-frame").elementHandle())?.contentFrame();
  await frame?.evaluate(() => {
    type Api = { asc_setCellFontName(name: string): void };
    (window as unknown as { Asc: { editor: Api } }).Asc.editor.asc_setCellFontName("Caladea");
  });
  await Promise.all([send(ben), send(anna)]);
  await expectForAll(anna, ben, anna, 1, ["Von Anna", "Von Ben"]);
});

test("an own comment deleted at once does not come back as an answer", async ({
  page: anna,
  browser,
}, testInfo) => {
  await slowDown(anna);
  const { ben } = await openTogether(anna, browser, testInfo);
  await write(anna, "B2", "Von Anna");
  await write(ben, "B2", "Von Ben");
  await Promise.all([send(ben), send(anna)]);
  await card(anna).filter({ hasText: "Von Anna" }).getByRole("button", { name: "Kommentar löschen" }).click();
  await anna.waitForTimeout(3_000);
  await expectForAll(anna, ben, anna, 1, ["Von Ben"]);
});
