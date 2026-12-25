import { expect } from "@playwright/test";
import {
  answer,
  askAlone,
  askTogether,
  canUndo,
  card,
  EDITORS,
  type Editor,
  lockEngine,
  send,
  slowLine,
  texts,
  write,
} from "./comments-together";
import { test } from "./test";

/** Antworten von zwei Personen auf denselben Kommentar: Jede ändert nur ihre eigene (#511). */

for (const editor of EDITORS) {
  test(`undoing an answer in a ${editor.editor} leaves the later one of someone else`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    // Annas Uhr geht fünf Minuten vor; die Reihenfolge bleibt trotzdem die, in der sie schreiben.
    await anna.addInitScript(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 5 * 60_000;
    });
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await answer(anna, "Von Anna", ben);
    await answer(ben, "Von Ben", anna);
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Anna", "Von Ben"]);

    await anna.bringToFront();
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig" }).click();
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Ben"]);
    await expectForAll(["Frage", "Von Ben"]);
  });

  test(`two answers at the same moment in a ${editor.editor} both stay`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await write(anna, "Von Anna");
    await write(ben, "Von Ben");
    await Promise.all([send(anna), send(ben)]);
    await expectForAll(["Frage", "Von Anna", "Von Ben"]);
  });

  test(`what someone does to a comment in a ${editor.editor} waits for a change of others`, async ({
    page,
  }, testInfo) => {
    const errors = await askAlone(page, testInfo, editor);

    // So sperrt die Engine, solange sie Änderungen anderer einspielt (common/CollaborativeEditingBase.js).
    await lockEngine(page, true);
    await write(page, "Eins");
    await send(page);
    await lockEngine(page, false);
    await expect(texts(page)).toHaveText(["Frage", "Eins"]);

    await lockEngine(page, true);
    await page.getByRole("button", { name: "Als erledigt markieren" }).click();
    await lockEngine(page, false);
    await expect(page.getByRole("button", { name: "Wieder öffnen" })).toBeVisible();

    await lockEngine(page, true);
    await page.getByRole("button", { name: "Kommentar löschen" }).click();
    await lockEngine(page, false);
    await expect(texts(page)).toHaveCount(0);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

  test(`an answer in a ${editor.editor} leaves the comment resolved, sent late and when undone`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    // So antwortet Anna, bevor sie von „Erledigt“ hört.
    const line = await slowLine(anna);
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await canUndo(anna);
    line.hold();
    await write(anna, "Von Anna");
    await send(anna);
    await expect(texts(anna)).toHaveText(["Frage", "Von Anna"]);
    await ben.bringToFront();
    await card(ben).getByRole("button", { name: "Als erledigt markieren" }).click();
    await expect(card(ben)).toHaveAttribute("data-resolved", "true");
    // Erst wenn das Relay „Erledigt“ hat, kommt Annas Antwort dort an.
    await line.othersFirst();
    line.release();
    const expectResolved = async (thread: string[]) => {
      for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Erledigt", ...thread]);
    };
    await expectResolved(["Frage", "Von Anna"]);

    await anna.bringToFront();
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig" }).click();
    await expectResolved(["Frage"]);
    await expectForAll(["Erledigt", "Frage"]);
  });

  test(`an answer in a ${editor.editor} sent late comes after the one the others already have`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const line = await slowLine(anna);
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await canUndo(anna);
    line.hold();
    await write(anna, "Von Anna");
    await send(anna);
    await expect(texts(anna)).toHaveText(["Frage", "Von Anna"]);
    await write(ben, "Von Ben");
    await send(ben);
    await expect(texts(ben)).toHaveText(["Frage", "Von Ben"]);
    // Erst wenn das Relay Bens Antwort hat, kommt Annas dort an.
    await line.othersFirst();
    line.release();
    // Bens rückt bei Anna über ihre eigene.
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Ben", "Von Anna"]);
    await expectForAll(["Frage", "Von Ben", "Von Anna"]);
    // Die Tabelle sortiert beim Öffnen nach der Uhrzeit.
    if (editor.editor !== "spreadsheet")
      await expect(texts(anna)).toHaveText(["Frage", "Von Ben", "Von Anna"]);
  });

  test(`undo and redo of answers in a ${editor.editor} go step by step when working alone`, async ({
    page,
  }, testInfo) => {
    await askAlone(page, testInfo, editor);
    for (const text of ["Eins", "Zwei"]) {
      await write(page, text);
      await send(page);
      await expect(texts(page).last()).toHaveText(text);
    }
    for (const [button, thread] of [
      ["Rückgängig", ["Frage", "Eins"]],
      ["Rückgängig", ["Frage"]],
      ["Wiederholen", ["Frage", "Eins"]],
      ["Wiederholen", ["Frage", "Eins", "Zwei"]],
    ] as const) {
      await canUndo(page);
      await page.getByRole("button", { name: button }).click();
      await expect(texts(page)).toHaveText([...thread]);
    }
  });
}

test("an answer in a spreadsheet arrives while someone else holds the comment's lock, and deleting works", async ({
  page,
}, testInfo) => {
  const spreadsheet = EDITORS.find(({ editor }) => editor === "spreadsheet") as Editor;
  await askAlone(page, testInfo, spreadsheet);
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  // Jede Anfrage nach der Sperre wird abgelehnt (cell/model/CellComment.js isLockedComment).
  await frame?.evaluate(() => {
    const { CCellCommentator } = (
      window as unknown as {
        AscCommonExcel: {
          CCellCommentator: {
            prototype: { isLockedComment(comment: unknown, answer: (isGranted: boolean) => void): void };
          };
        };
      }
    ).AscCommonExcel;
    CCellCommentator.prototype.isLockedComment = (_comment, answer) => answer(false);
  });
  await write(page, "Antwort");
  await send(page);
  await expect(texts(page)).toHaveText(["Frage", "Antwort"]);
  // Die Engine selbst fragt beim Löschen danach; sonst hätte der Test die Sperre gar nicht getroffen.
  await frame?.evaluate(() => {
    type Sheet = { aComments: { asc_getId(): string }[] };
    type Api = { wb: { removeComment(id: string): void }; wbModel: { getActiveWs(): Sheet } };
    const { editor } = (window as unknown as { Asc: { editor: Api } }).Asc;
    for (const comment of [...editor.wbModel.getActiveWs().aComments])
      editor.wb.removeComment(comment.asc_getId());
  });
  await page.waitForTimeout(500);
  await expect(texts(page)).toHaveText(["Frage", "Antwort"]);
  // Der Editor holt sie dafür nicht (#566).
  await page.getByRole("button", { name: "Kommentar löschen" }).click();
  await expect(texts(page)).toHaveCount(0);
});
