import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { browserOf, collectErrors, openDocument, openOwnFolder, upload } from "./app";

/** Markieren, kopieren und einfügen, wie es die Tests zur Zwischenablage brauchen. */

/** Öffnet die Datei; in der Zwischenablage steht „vorher“. */
export const openWithClipboard = async (page: Page, testInfo: TestInfo, name: string) => {
  // Schreiben darf eine Seite in Chrome von sich aus; nur Playwrights Chromium ohne Fenster verweigert es.
  if (browserOf(page) === "chromium") await page.context().grantPermissions(["clipboard-write"]);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const search = page.getByRole("searchbox");
  await search.fill("vorher");
  await search.press("ControlOrMeta+a");
  await search.press("ControlOrMeta+c");
  await search.fill("");
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
};

/** Der Text in der Zwischenablage, eingefügt in ein eigenes Feld. */
export const pasted = async (page: Page): Promise<string> => {
  await page.evaluate(() => {
    const field = Object.assign(document.createElement("textarea"), { id: "paste-here" });
    field.style.cssText = "position:fixed;top:0;left:0;z-index:9999";
    document.body.append(field);
  });
  const field = page.locator("#paste-here");
  await field.focus();
  await page.keyboard.press("ControlOrMeta+v");
  const text = (await field.inputValue()).trim();
  await field.evaluate((element) => element.remove());
  return text;
};

/** Kopiert den Text außerhalb des Dokuments, wie in einem anderen Programm. */
export const copyElsewhere = async (page: Page, text: string) => {
  await page.evaluate(() => {
    document.body.append(Object.assign(document.createElement("textarea"), { id: "copy-here" }));
  });
  const field = page.locator("#copy-here");
  await field.fill(text);
  await field.press("ControlOrMeta+a");
  await field.press("ControlOrMeta+c");
  await field.evaluate((element) => element.remove());
};

/** Wählt einen Eintrag im Menü „Bearbeiten“. */
export const chooseFromMenu = async (page: Page, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Bearbeiten", exact: true }).click();
  await page
    .getByRole("menu", { name: "Bearbeiten" })
    .getByRole("menuitem", { name: new RegExp(`^${entry}`) })
    .click();
};

export const pdfTool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

/** Das Eingabefeld der Engine, an das die Tasten gehen. */
export const engineInput = (page: Page) =>
  page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");

/** Der markierte Text (word/api.js asc_GetSelectedText); nur für Tests. */
export const markedText = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() =>
    (window as unknown as { editor: { asc_GetSelectedText(): string } }).editor.asc_GetSelectedText().trim(),
  );
};

/** Markiert die erste Zeile von hello.docx, „Hallo Schreibzeug“. */
export const markFirstLine = async (page: Page) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("Shift+End");
  await expect.poll(() => markedText(page)).toBe("Hallo Schreibzeug");
};

/** Markiert den Titel der ersten Folie von vortrag.pptx, „Lagerverwaltung“. */
export const markTitle = async (page: Page) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const title = { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 };
  await page.getByTestId("engine-frame").click({ position: title });
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect.poll(() => markedText(page)).toBe("Lagerverwaltung");
};
