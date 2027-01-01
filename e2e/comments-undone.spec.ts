import { expect } from "@playwright/test";
import {
  answer,
  askTogether,
  canUndo,
  EDITORS,
  type Editor,
  send,
  slowLine,
  texts,
  write,
} from "./comments-together";
import { test } from "./test";

/** „Rückgängig“ einer Antwort, die noch nicht gesendet ist oder gerade zurückgenommen wird (#511). */

for (const editor of EDITORS) {
  test(`an answer in a ${editor.editor} undone before it was sent stays away when another one arrives`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const line = await slowLine(anna);
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await canUndo(anna);
    line.hold();
    await write(anna, "Verworfen");
    await send(anna);
    await anna.getByRole("button", { name: "Rückgängig" }).click();
    await expect(texts(anna)).toHaveText(["Frage"]);
    await write(ben, "Von Ben");
    await send(ben);
    await expect(texts(ben)).toHaveText(["Frage", "Von Ben"]);
    // Bis das Relay Bens Antwort hat.
    await line.othersFirst();
    line.release();
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Ben"]);
    await expectForAll(["Frage", "Von Ben"]);
  });
}

// Zu zweit wartet „Rückgängig“ auf das Relay; die Tabelle leert danach ihren Verlauf und schickt nur das
// „Rückgängig“ (cell/model/CollaborativeEditing.js sendChanges mit changesToSend).
test("an answer in a spreadsheet written while an undo waits for the relay reaches everyone", async ({
  page: anna,
  browser,
}, testInfo) => {
  const spreadsheet = EDITORS.filter(({ editor }) => editor === "spreadsheet");
  const line = await slowLine(anna);
  const { ben, expectForAll } = await askTogether(anna, browser, testInfo, spreadsheet[0] as Editor);
  await answer(anna, "Vertippt", ben);
  await canUndo(anna);
  line.hold();
  await anna.getByRole("button", { name: "Rückgängig" }).click();
  await write(anna, "Richtig");
  await send(anna);
  await anna.waitForTimeout(1_000);
  line.release();
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Richtig"]);
  await expectForAll(["Frage", "Richtig"]);
});
