import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signUp,
  upload,
} from "./app";
import { violations } from "./axe";
import { formulaBar, goTo } from "./sheet";

/**
 * Was eine Person sieht, die nicht bearbeiten darf (#336): mit „Darf ansehen“ geteilt oder in einer
 * älteren Version. Sie liest alle Kommentare und jedes Blatt, ändern kann sie nichts.
 */

const banner = (page: Page) => page.getByRole("banner");
const comments = (page: Page) => page.getByRole("complementary", { name: "Kommentare" });

/** Was die Seiten eines Tests melden, auch nach dem Öffnen. */
const reported: string[][] = [];
const watch = (page: Page): string[] => {
  const errors = collectErrors(page);
  reported.push(errors);
  return errors;
};
test.beforeEach(() => {
  reported.length = 0;
});
test.afterEach(() => {
  expect(reported.flat().filter((line) => line.includes("[engine]"))).toEqual([]);
});

const open = async (page: Page, testInfo: TestInfo, name: string): Promise<string> => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, watch(page));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  return openFileId(page);
};

const COMMENT = ["Bitte prüfen"];
const ANSWERED = ["Bitte prüfen", "Mache ich"];

type EngineWindow = {
  editor: { WordControl: { m_dScrollY: number } };
  Asc: { editor: { wb: { getWorksheet: () => { visibleRange: { r1: number } } } } };
};
const engine = (page: Page) => page.getByTestId("engine-frame").contentFrame().locator("body");

/** Ein Kommentar mit den Antworten darauf, gespeichert. */
const commentOn = async (page: Page, menu: string, entry: RegExp, [text = "", ...answers]: string[]) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: entry }).click();
  await comments(page).getByRole("textbox").fill(text);
  await page.keyboard.press("Control+Enter");
  const card = comments(page).getByRole("article");
  await expect(card).toContainText(text);
  for (const answer of answers) {
    await card.getByRole("textbox").fill(answer);
    await page.keyboard.press("Control+Enter");
    await expect(card).toContainText(answer);
  }
  await save(page);
};

/** Ben mit eigenem Konto; Anna teilt die offene Datei mit ihm, nur zum Ansehen. */
const shareWithViewer = async (page: Page, browser: Browser, testInfo: TestInfo): Promise<Page> => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signUp(ben, { name: "Ben Krämer", email, password: own.password });
  await banner(page).getByRole("button", { name: "Teilen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-Mail des Kontos").fill(email);
  await dialog.getByLabel("Recht", { exact: true }).selectOption({ label: "Darf ansehen" });
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog.locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
  return ben;
};

/** Die Kommentare in der Spalte, ohne etwas zum Ändern. */
const expectCommentsToRead = async (page: Page, texts: string[]) => {
  await expect(banner(page).getByRole("button", { name: /^Kommentare/ })).toHaveText("1");
  await banner(page)
    .getByRole("button", { name: /^Kommentare/ })
    .click();
  const card = comments(page).getByRole("article");
  await expect(card).toHaveCount(1);
  for (const text of texts) await expect(card).toContainText(text);
  await expect(card.getByRole("textbox")).toHaveCount(0);
  for (const name of ["Antworten", "Als erledigt markieren", "Kommentar löschen"])
    await expect(card.getByRole("button", { name })).toHaveCount(0);
};

const reopen = async (page: Page, url: string) => {
  await page.goto(url);
  await expectEditorReady(page, watch(page));
  await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
};

for (const { name, menu, entry, texts } of [
  { name: "hello.docx", menu: "Einfügen", entry: /^Kommentar/, texts: ANSWERED },
  { name: "preise.xlsx", menu: "Einfügen", entry: /^Kommentar/, texts: ANSWERED },
  { name: "vortrag.pptx", menu: "Einfügen", entry: /^Kommentar/, texts: ANSWERED },
  // Ohne Antwort: Im PDF macht sie die Notiz zur erledigten (#345), und die zählt der Knopf nicht.
  { name: "formular.pdf", menu: "Kommentieren", entry: /^Notiz/, texts: COMMENT },
])
  test(`${name}, only to look at, shows its comments`, async ({ page, browser }, testInfo) => {
    const fileId = await open(page, testInfo, name);
    await commentOn(page, menu, entry, texts);
    const ben = await shareWithViewer(page, browser, testInfo);
    await reopen(ben, `/edit/${fileId}`);
    await expectCommentsToRead(ben, texts);
  });

test("a viewer reads that a comment is resolved", async ({ page, browser }, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  await commentOn(page, "Einfügen", /^Kommentar/, COMMENT);
  await comments(page).getByRole("button", { name: "Als erledigt markieren" }).click();
  await save(page);
  const ben = await shareWithViewer(page, browser, testInfo);
  await reopen(ben, `/edit/${fileId}`);
  await banner(ben)
    .getByRole("button", { name: /^Kommentare/ })
    .click();
  // In Worten: Den Knopf „Wieder öffnen“, der es beim Bearbeiten sagt, gibt es hier nicht.
  const card = comments(ben).getByRole("article");
  await expect.soft(card.getByText("Erledigt", { exact: true })).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await ben.evaluate((name) => document.documentElement.setAttribute("data-theme", name), theme);
    expect.soft(await violations(ben, "aside article"), theme).toEqual([]);
  }
});

test("a viewer jumps from a comment to its place in the text", async ({ page, browser }, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  // Nicht am Anfang: Dort steht Bens Cursor schon, und ohne ihn zu bewegen, scrollt die Engine nicht.
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Control+Shift+ArrowRight");
  await commentOn(page, "Einfügen", /^Kommentar/, COMMENT);
  const ben = await shareWithViewer(page, browser, testInfo);
  await reopen(ben, `/edit/${fileId}`);
  await expectCommentsToRead(ben, COMMENT);
  const scrolled = () =>
    engine(ben).evaluate(() => (window as unknown as EngineWindow).editor.WordControl.m_dScrollY);
  await ben.getByTestId("engine-frame").hover({ position: { x: 400, y: 400 } });
  // Ein Schritt am Mausrad bewegt die Seite um 45 px, egal wie weit.
  for (const _ of Array(6)) await ben.mouse.wheel(0, 100);
  await expect.poll(scrolled).toBe(270);
  await comments(ben).getByRole("article").getByRole("button").click();
  await expect.poll(scrolled).toBeLessThan(200);
});

test("a viewer jumps from a comment to its cell", async ({ page, browser }, testInfo) => {
  const fileId = await open(page, testInfo, "preise.xlsx");
  await commentOn(page, "Einfügen", /^Kommentar/, COMMENT);
  const ben = await shareWithViewer(page, browser, testInfo);
  await reopen(ben, `/edit/${fileId}`);
  await expectCommentsToRead(ben, COMMENT);
  const firstRow = () =>
    engine(ben).evaluate(
      () => (window as unknown as EngineWindow).Asc.editor.wb.getWorksheet().visibleRange.r1,
    );
  await goTo(ben, "A200");
  await expect.poll(firstRow).toBeGreaterThan(100);
  await comments(ben).getByRole("article").getByRole("button").click();
  await expect.poll(firstRow).toBeLessThan(20);
});

test("an older version shows its comments or says there are none", async ({ page }, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  await commentOn(page, "Einfügen", /^Kommentar/, ANSWERED);
  const versions = await page.request.get(`/api/files/${fileId}/versions`);
  const commented = Math.max(
    ...((await versions.json()) as { number: number }[]).map(({ number }) => number),
  );
  // Eine neuere darüber; die Sitzung im Editor ist dafür zu.
  const first = await page.request.get(`/api/files/${fileId}/content?version=1`);
  await page.goto("about:blank");
  const stored = await page.request.put(`/api/files/${fileId}/content`, { data: await first.body() });
  expect(stored.ok()).toBe(true);
  await reopen(page, `/edit/${fileId}?version=${commented}`);
  await expectCommentsToRead(page, ANSWERED);

  await reopen(page, `/edit/${fileId}?version=1`);
  await banner(page)
    .getByRole("button", { name: /^Kommentare/ })
    .click();
  // Ohne den Rat, einen hinzuzufügen: Das geht hier nicht.
  await expect(comments(page).getByText("Noch keine Kommentare.", { exact: true })).toBeVisible();
});

/** Wechselt das Blatt mit Maus und Tastatur; mehr geht dort nicht. */
const expectSheetsToRead = async (page: Page) => {
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  const [first, second] = [tabs.first(), tabs.last()];
  await expect(first).toHaveAttribute("aria-selected", "true");
  const onFirst = await formulaBar(page).inputValue();
  await second.click();
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(formulaBar(page)).not.toHaveValue(onFirst);
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(formulaBar(page)).toHaveValue(onFirst);

  await first.dblclick();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Blatt hinzufügen" })).toBeDisabled();
  await expect(
    page.getByRole("navigation", { name: "Tabellenblätter" }).getByRole("button").last(),
  ).toBeDisabled();
};

test("sheets switch for a viewer and in an older version", async ({ page, browser }, testInfo) => {
  const fileId = await open(page, testInfo, "preise.xlsx");
  await commentOn(page, "Einfügen", /^Kommentar/, ANSWERED);
  const ben = await shareWithViewer(page, browser, testInfo);
  await reopen(ben, `/edit/${fileId}`);
  await expectSheetsToRead(ben);
  await reopen(page, `/edit/${fileId}?version=1`);
  await expectSheetsToRead(page);
});
