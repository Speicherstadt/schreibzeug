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
  await expect(page.getByRole("alert")).toContainText("nicht angelegt");
  await expect(field).toHaveValue("Bitte prüfen");
  await expect(field).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  // Mit der Maus gibt die Spalte den Fokus sonst ins Dokument (ui/return-focus.tsx useClickFocus).
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.keyboard.type("!");
  await expect(field).toHaveValue("Bitte prüfen!");
  await field.fill("Bitte prüfen");

  await lockFirstParagraph(page, false);
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("article")).toContainText("Bitte prüfen");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await save(page);
  expect(partXml(await storedDocx(page, fileId), "word/comments.xml")).toContain("Bitte prüfen");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

// 683 × 384 ist ein Bildschirm mit 1366 × 768 bei 200 % Zoom (WCAG 1.4.4).
test("the message on a refused comment is in view at 200 % zoom", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+Shift+ArrowRight");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  const field = page.getByRole("textbox", { name: "Kommentar zur Auswahl" });
  await field.fill("Bitte prüfen");
  await page.setViewportSize({ width: 683, height: 384 });

  await lockFirstParagraph(page, true);
  await field.press("Control+Enter");
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 0.95 });
  await expect(field).toBeFocused();
});

/** Hält die Engine an wie bei unterbrochener Verbindung (common/CollaborativeEditingBase.js), oder lässt sie weiter. */
const holdEngine = (page: Page, held: boolean) =>
  page
    .getByTestId("engine-frame")
    .contentFrame()
    .locator("body")
    .evaluate((_, isHeld) => {
      const { AscCommon } = window as unknown as {
        AscCommon: { CollaborativeEditing: { Set_GlobalLock(on: boolean): void } };
      };
      AscCommon.CollaborativeEditing.Set_GlobalLock(isHeld);
    }, held);

const fromMenu = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
};
const fromToolbar = (page: Page) => page.getByRole("button", { name: "Notiz", exact: true }).click();

for (const { file, label, compose } of [
  { file: "vortrag.pptx", label: "Kommentar zur Folie", compose: fromMenu },
  { file: "formular.pdf", label: "Notiz zur Seite", compose: fromToolbar },
])
  test(`a comment in ${file} stays in its field while the engine takes none`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await openDocument(page, file, errors);
    await compose(page);
    const field = page.getByRole("textbox", { name: label });
    await field.fill("Bitte prüfen");

    await holdEngine(page, true);
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("alert")).toContainText("nicht angelegt");
    await expect(field).toHaveValue("Bitte prüfen");
    await expect(page.getByRole("article")).toHaveCount(0);

    await holdEngine(page, false);
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("article")).toContainText("Bitte prüfen");
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
