import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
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
import { card, commentOn, selectSlides, thumbnail, vortrag } from "./slide-list";
import { test } from "./test";

/** Verschobene Folien behalten ihre Kommentare (#569); vortrag.pptx hat drei Folien. */

/** Folie 1 mit einem erledigten Kommentar samt Antwort, Folie 2 mit einem offenen. */
const openCommented = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  await commentOn(page, 1, "Titel kürzer?");
  const first = card(page, "Titel kürzer?");
  await first.getByRole("textbox", { name: "Antworten" }).fill("Ist gekürzt.");
  await first.getByRole("button", { name: "Antworten", exact: true }).click();
  await first.getByRole("button", { name: "Als erledigt markieren" }).click();
  await commentOn(page, 2, "Ziele prüfen");
  return errors;
};

/** Beide Kommentare sind ganz da, und „Zur Folie springen“ führt zu diesen Folien. */
const expectComments = async (page: Page, slides: { title: number; goals: number }) => {
  const [title, goals] = [card(page, "Titel kürzer?"), card(page, "Ziele prüfen")];
  await expect(title).toHaveCount(1);
  await expect(title).toContainText("Ist gekürzt.");
  await expect(title).toHaveAttribute("data-resolved", "true");
  await expect(goals).toHaveCount(1);
  await expect(goals).toHaveAttribute("data-resolved", "false");
  for (const [comment, slide] of [
    [title, slides.title],
    [goals, slides.goals],
  ] as const) {
    await comment.getByRole("button", { name: "Zur Folie springen" }).click();
    await expect(page.getByTestId("slide-position")).toHaveText(`Folie ${slide} von 3`);
  }
};

const moves = [
  {
    how: "one place down with the keyboard",
    move: async (page: Page) => {
      await selectSlides(page, 1);
      await page.keyboard.press("Control+ArrowDown");
    },
    after: { title: 2, goals: 1 },
  },
  {
    how: "to the end with the keyboard",
    move: async (page: Page) => {
      await selectSlides(page, 1);
      await page.keyboard.press("Control+Shift+ArrowDown");
    },
    after: { title: 3, goals: 1 },
  },
  {
    how: "two at once",
    move: async (page: Page) => {
      await selectSlides(page, 1, 2);
      await page.keyboard.press("Control+ArrowDown");
    },
    after: { title: 2, goals: 3 },
  },
  {
    how: "by dragging it",
    move: async (page: Page) => {
      const [from, to] = [await thumbnail(page, 1), await thumbnail(page, 2)];
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y + to.height / 2 + 3, { steps: 15 });
      await page.mouse.up();
    },
    after: { title: 2, goals: 1 },
  },
];
for (const { how, move, after } of moves)
  test(`moving a slide ${how} keeps its comments, also in the file`, async ({ page }, testInfo) => {
    const errors = await openCommented(page, testInfo);
    await move(page);
    await expectComments(page, after);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
    await expectComments(page, { title: 1, goals: 2 });
    await page.getByRole("button", { name: "Wiederholen", exact: true }).click();
    await expectComments(page, after);

    await save(page);
    const stored = Object.entries(unzipSync(await storedDocx(page, openFileId(page))))
      .filter(([name]) => name.startsWith("ppt/comments/"))
      .map(([, bytes]) => strFromU8(bytes))
      .join("");
    for (const text of ["Titel kürzer?", "Ist gekürzt.", "Ziele prüfen"]) expect(stored).toContain(text);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("a deleted slide still takes its comments with it, and undo brings both back", async ({
  page,
}, testInfo) => {
  await openCommented(page, testInfo);
  // Nach einem Verschieben: Das Löschen danach ist wieder das der Engine.
  await selectSlides(page, 1);
  await page.keyboard.press("Control+ArrowDown");
  await expectComments(page, { title: 2, goals: 1 });
  await selectSlides(page, 2);
  await page.keyboard.press("Delete");
  await expect(card(page, "Titel kürzer?")).toHaveCount(0);
  await expect(card(page, "Ziele prüfen")).toHaveCount(1);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expectComments(page, { title: 2, goals: 1 });
});

const openForTwo = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  await openCommented(page, testInfo);
  await save(page);
  const ben = await openAs(browser, page.url(), testInfo);
  await ben.page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expectComments(ben.page, { title: 1, goals: 2 });
  await page.bringToFront();
  return ben.page;
};

test("the other person keeps the comments of a moved slide too, also after undo", async ({
  page,
  browser,
}, testInfo) => {
  const ben = await openForTwo(page, browser, testInfo);
  await selectSlides(page, 1);
  await page.keyboard.press("Control+ArrowDown");
  await expect(async () => expectComments(ben, { title: 2, goals: 1 })).toPass({ timeout: 30_000 });
  await expectComments(page, { title: 2, goals: 1 });

  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(async () => expectComments(ben, { title: 1, goals: 2 })).toPass({ timeout: 30_000 });
  await expectComments(page, { title: 1, goals: 2 });
});
