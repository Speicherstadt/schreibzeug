import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { canUndo, slowLine } from "./comments-together";
import { card, commentOn, engineSlides, fileSlides, vortrag } from "./slide-list";
import { test } from "./test";

/** Zwei Personen legen Kommentare derselben Folie an und löschen sie (#605). */

/** Fragt vor dem Löschen nach der Sperre des Kommentars; ohne die Antwort bliebe er stehen. */
const LOCK_QUESTION = ["getLock"];

const openForTwo = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const annaErrors = collectErrors(anna);
  await openOwnFolder(anna, testInfo);
  await upload(anna, vortrag, "vortrag.pptx");
  await openDocument(anna, "vortrag.pptx", annaErrors);
  for (const text of ["Eins", "Zwei", "Drei"]) await commentOn(anna, 1, text);
  await save(anna);
  const { page: ben, errors } = await openAs(browser, anna.url(), testInfo);
  await ben.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(card(ben, "Drei")).toHaveCount(1);
  await anna.bringToFront();

  /** Beide sehen genau diese Kommentare, die Engine hält sie bei beiden gleich, und so stehen sie in der Datei. */
  const expectForAll = async (comments: string[], saver: Page) => {
    const shown = async (page: Page) =>
      (await page.getByRole("complementary").getByRole("article").locator("p").allTextContents()).sort();
    const held = async (page: Page) => (await engineSlides(page))[0]?.comments;
    for (const page of [anna, ben]) {
      await expect.poll(() => shown(page)).toEqual(comments.toSorted());
      await expect.poll(async () => (await held(page))?.toSorted()).toEqual(comments.toSorted());
    }
    const order = await held(anna);
    expect(await held(ben)).toEqual(order);
    await saver.bringToFront();
    await save(saver);
    expect(fileSlides(await storedDocx(saver, openFileId(saver)))[0]?.comments).toEqual(order);
    expect([...annaErrors, ...errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  };
  return { ben, expectForAll };
};

const remove = (page: Page, text: string) =>
  card(page, text).getByRole("button", { name: "Kommentar löschen" }).click();
const undo = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
};

for (const saver of ["Anna", "Ben"])
  test(`two comments of a slide deleted at the same moment are the only ones gone, saved by ${saver}`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { ben, expectForAll } = await openForTwo(anna, browser, testInfo);
    await canUndo(anna);
    await Promise.all([remove(anna, "Eins"), remove(ben, "Zwei")]);
    await expectForAll(["Drei"], saver === "Anna" ? anna : ben);
  });

test("a deletion that arrives late removes its own comment, and each undo brings back its own", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna, LOCK_QUESTION);
  const { ben, expectForAll } = await openForTwo(anna, browser, testInfo);
  await canUndo(anna);
  line.hold();
  await remove(anna, "Eins");
  await expect(card(anna, "Eins")).toHaveCount(0);
  await remove(ben, "Zwei");
  await line.othersFirst();
  line.release();
  await expectForAll(["Drei"], anna);

  await undo(anna);
  await expectForAll(["Eins", "Drei"], ben);
  await undo(ben);
  await expectForAll(["Eins", "Zwei", "Drei"], anna);
});

test("comments added and deleted at the same moment end up the same for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna, LOCK_QUESTION);
  const { ben, expectForAll } = await openForTwo(anna, browser, testInfo);
  await canUndo(anna);
  line.hold();
  await commentOn(anna, 1, "Von Anna");
  await commentOn(ben, 1, "Von Ben");
  await remove(ben, "Eins");
  await line.othersFirst();
  line.release();
  await expectForAll(["Zwei", "Drei", "Von Anna", "Von Ben"], anna);
});

test("undoing an own comment leaves the later one of someone else", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, expectForAll } = await openForTwo(anna, browser, testInfo);
  await commentOn(anna, 1, "Von Anna");
  await expect(card(ben, "Von Anna")).toHaveCount(1);
  await commentOn(ben, 1, "Von Ben");
  await remove(ben, "Eins");
  await expect(card(anna, "Von Ben")).toHaveCount(1);
  await expect(card(anna, "Eins")).toHaveCount(0);
  await undo(anna);
  await expectForAll(["Zwei", "Drei", "Von Ben"], anna);
});
