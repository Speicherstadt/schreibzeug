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
import { engineSlides, fileSlides, selectSlides, vortrag } from "./slide-list";
import { test } from "./test";

/** Zwei Personen verschieben Folien; keine steht danach doppelt da (#604). */

const [START, GOALS, PLAN] = ["Lagerverwaltung", "Ziele", "Zeitplan"] as const;

const openForTwo = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const annaErrors = collectErrors(anna);
  await openOwnFolder(anna, testInfo);
  await upload(anna, vortrag, "vortrag.pptx");
  await openDocument(anna, "vortrag.pptx", annaErrors);
  const { page: ben, errors } = await openAs(browser, anna.url(), testInfo);
  await anna.bringToFront();
  const ids = (await engineSlides(anna)).map(({ slide }) => slide);
  const titles = async (page: Page) =>
    (await engineSlides(page)).map(({ slide }) => [START, GOALS, PLAN][ids.indexOf(slide)]);

  /** Bei beiden stehen genau diese Folien in dieser Reihenfolge, und so auch in der Datei. */
  const expectForAll = async (slides: string[], saver: Page) => {
    for (const page of [anna, ben]) {
      await expect.poll(() => titles(page)).toEqual(slides);
      await expect(page.getByTestId("slide-position")).toContainText(`von ${slides.length}`);
    }
    await saver.bringToFront();
    await save(saver);
    expect(fileSlides(await storedDocx(saver, openFileId(saver))).map(({ slide }) => slide)).toEqual(slides);
    expect([...annaErrors, ...errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  };
  return { ben, titles, expectForAll };
};

const move = async (page: Page, slide: number, keys: string) => {
  await page.bringToFront();
  await selectSlides(page, slide);
  await page.keyboard.press(keys);
};
const undo = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
};

test("a slide two people move at the same moment stays once, where the later one put it", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna);
  const { ben, titles, expectForAll } = await openForTwo(anna, browser, testInfo);
  await canUndo(anna);
  line.hold();
  await move(anna, 1, "Control+ArrowDown");
  await expect.poll(() => titles(anna)).toEqual([GOALS, START, PLAN]);
  await move(ben, 1, "Control+Shift+ArrowDown");
  await expect.poll(() => titles(ben)).toEqual([GOALS, PLAN, START]);
  await line.othersFirst();
  line.release();
  await expectForAll([GOALS, START, PLAN], anna);

  // Annas Schritt ist weg, Bens gilt noch.
  await undo(anna);
  await expectForAll([GOALS, PLAN, START], anna);
  await undo(ben);
  await expectForAll([START, GOALS, PLAN], ben);
});

test("a slide one person moves and another deletes stays once when both undo", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna);
  const { ben, titles, expectForAll } = await openForTwo(anna, browser, testInfo);
  await move(anna, 1, "Control+ArrowDown");
  await expect.poll(() => titles(ben)).toEqual([GOALS, START, PLAN]);
  await ben.bringToFront();
  await selectSlides(ben, 2);
  await ben.keyboard.press("Delete");
  await expect.poll(() => titles(anna)).toEqual([GOALS, PLAN]);
  await undo(anna);
  await expectForAll([START, GOALS, PLAN], anna);
  // Sie ist schon wieder da; Bens „Rückgängig“ lässt sie dort, auch wenn es bei Anna ankommt.
  line.hold();
  line.release();
  await undo(ben);
  await line.othersFirst();
  await expectForAll([START, GOALS, PLAN], ben);
  expect(await titles(anna)).toEqual([START, GOALS, PLAN]);
});

test("different slides moved at the same moment end up in the same order for both", async ({
  page: anna,
  browser,
}, testInfo) => {
  const line = await slowLine(anna);
  const { ben, titles, expectForAll } = await openForTwo(anna, browser, testInfo);
  await canUndo(anna);
  line.hold();
  await move(anna, 1, "Control+Shift+ArrowDown");
  await expect.poll(() => titles(anna)).toEqual([GOALS, PLAN, START]);
  await move(ben, 3, "Control+Shift+ArrowUp");
  await expect.poll(() => titles(ben)).toEqual([PLAN, START, GOALS]);
  await line.othersFirst();
  line.release();
  await expectForAll([PLAN, GOALS, START], anna);
});
