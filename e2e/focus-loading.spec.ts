import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  row,
  save,
  storedXml,
  upload,
} from "./app";

/**
 * Lädt das Dokument fertig, während ein modaler Dialog offen ist, behält der Dialog Fokus und Tasten
 * (WCAG 2.2, 2.4.3 und 2.1.1; #437): Sonst landete Getipptes ungesehen im Dokument dahinter und würde
 * gespeichert.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");

/** Hält Anfragen zurück, wie auf einer langsamen Leitung, bis das Ergebnis aufgerufen wird. */
const hold = async (page: Page, url: string) => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() === "GET") await arrived;
    await route.continue();
  });
  return arrive;
};

/** Öffnet die Datei, deren Inhalt erst kommt, wenn das Ergebnis aufgerufen wird. */
const openSlowly = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile(name), name);
  const arrive = await hold(page, "**/api/files/*/content");
  await page.getByRole("link", { name, exact: true }).click();
  return async () => {
    arrive();
    await expectEditorReady(page, errors);
  };
};

const pick = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: entry }).click();
};

/** Ob der Fokus anderthalb Sekunden lang in jedem Bild im Dialog liegt: Die Engine nimmt ihn sich auch kurz nach dem Laden. */
const focusStaysInDialog = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const end = performance.now() + 1_500;
        const check = () => {
          if (!document.querySelector("dialog:modal")?.contains(document.activeElement)) resolve(false);
          else if (performance.now() > end) resolve(true);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );

/** Tippt in den offenen Dialog, schließt ihn mit Escape und prüft, dass das Dokument nichts davon hat. */
const typeAndClose = async (page: Page) => {
  const dialog = page.getByRole("dialog");
  expect(await focusStaysInDialog(page)).toBe(true);
  await page.keyboard.type("XYZ");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
  // In der Tabelle übernähme erst Enter eine angefangene Zelle.
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
};

test.describe("a document that finishes loading behind an open dialog", () => {
  for (const name of ["preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
    test(`leaves focus and keys to the dialog (${name})`, async ({ page }, testInfo) => {
      const finish = await openSlowly(page, testInfo, name);
      await pick(page, "Hilfe", "Über Schreibzeug");
      await finish();
      await typeAndClose(page);
      // Sofort gelesen: Nach dem automatischen Speichern stünde hier wieder „false“.
      expect(await page.getByTestId("editor-status").getAttribute("data-modified")).toBe("false");
    });
  }

  test("goes on with typing once the dialog is closed, in a text document", async ({ page }, testInfo) => {
    const finish = await openSlowly(page, testInfo, "hello.docx");
    await pick(page, "Hilfe", "Über Schreibzeug");
    await finish();
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.type("XYZ");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.getByTestId("editor-status").getAttribute("data-modified")).toBe("false");
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("weiter");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    await save(page);
    const xml = await storedXml(page, openFileId(page));
    expect(xml).toContain("weiter");
    expect(xml).not.toContain("XYZ");
  });

  test("goes on with typing in the cell of a spreadsheet", async ({ page }, testInfo) => {
    const finish = await openSlowly(page, testInfo, "preise.xlsx");
    await pick(page, "Hilfe", "Über Schreibzeug");
    await finish();
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("4711");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  });

  test("leaves the focus to a dialog of the page with a field, “Teilen”", async ({ page }, testInfo) => {
    const finish = await openSlowly(page, testInfo, "hello.docx");
    await pick(page, "Datei", "Teilen …");
    const field = page.getByRole("dialog").getByRole("textbox").first();
    await field.focus();
    await finish();
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.type("XYZ");
    await expect(field).toHaveValue("XYZ");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.getByTestId("editor-status").getAttribute("data-modified")).toBe("false");
  });

  test("leaves the focus to a dialog over an older version", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, testFile("hello.docx"), "hello.docx");
    const id = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    const data = await readFile(testFile("hello.docx"));
    expect((await page.request.put(`/api/files/${id}/content`, { data })).ok()).toBe(true);
    // Hier wartet die Engine selbst: Die Ansicht hat ihr Menü erst, wenn die Datei da ist.
    const arrive = await hold(page, "**/sdkjs/word/sdk-all.js*");
    await page.goto(`/edit/${id}?version=1`);
    await pick(page, "Datei", "Versionen …");
    await expect(page.getByRole("dialog")).toBeVisible();
    arrive();
    await expectEditorReady(page, errors);
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
  test(`without a dialog the document has the focus once it is loaded (${name})`, async ({
    page,
  }, testInfo) => {
    const finish = await openSlowly(page, testInfo, name);
    await finish();
    // Beim PDF gibt die Engine ihr Eingabefeld gleich wieder ab, der Fokus bleibt im Rahmen.
    await expect(page.getByTestId("engine-frame")).toBeFocused();
  });
}
