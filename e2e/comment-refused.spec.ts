import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { violations } from "./axe";
import { partXml } from "./docx";

/** Sperrt den ersten Absatz, wie wenn jemand anderes darin schreibt, oder gibt ihn frei (AscCommon.c_oAscLockTypes). */
const lockFirstParagraph = (page: Page, locked: boolean) =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("body")
    .evaluate((_, isLocked) => {
      type Paragraph = { Lock: { Set_Type(type: number, redraw: boolean): void } };
      const { editor } = window as unknown as {
        editor: { WordControl: { m_oLogicDocument: { Content: Paragraph[] } } };
      };
      const OTHER = 3;
      const NONE = 1;
      editor.WordControl.m_oLogicDocument.Content[0]?.Lock.Set_Type(isLocked ? OTHER : NONE, false);
    }, locked);

test("a comment on a paragraph someone else is writing in stays in its field until it is taken", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const fileId = openFileId(page);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+Shift+ArrowRight");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  const field = page.getByRole("textbox", { name: "Kommentar zur Auswahl" });
  await field.fill("Bitte prüfen");

  await lockFirstParagraph(page, true);
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("alert")).toContainText("noch nicht angelegt");
  await expect(field).toHaveValue("Bitte prüfen");
  await expect(field).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  await lockFirstParagraph(page, false);
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await save(page);
  expect(partXml(await storedDocx(page, fileId), "word/comments.xml")).toContain("Bitte prüfen");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
