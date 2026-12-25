import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  focusStaysInDialog,
  hold,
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

/** Öffnet die Datei; die Engine und damit das Dokument kommen erst, wenn das Ergebnis aufgerufen wird. */
const openSlowly = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile(name), name);
  const arrive = await hold(page, "**/sdkjs/*/sdk-all.js*");
  await page.getByRole("link", { name, exact: true }).click();
  return async () => {
    await arrive();
    await expectEditorReady(page, errors);
  };
};

const pick = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: entry }).click();
};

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
    await arrive();
    await expectEditorReady(page, errors);
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the PDF gets the focus when the dialog closes before the pages are there", async ({
    page,
  }, testInfo) => {
    // Beim PDF legt die Engine ihr Eingabefeld an und holt den Fokus, bevor sie die Seiten zeichnen kann; erst
    // danach meldet der Editor, wohin der Fokus nach einem Dialog geht.
    const showPages = await hold(page, "**/sdkjs/pdf/src/engine/drawingfile.wasm*");
    const finish = await openSlowly(page, testInfo, "formular.pdf");
    await pick(page, "Hilfe", "Über Schreibzeug");
    const finished = finish();
    await engineInput(page).waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await showPages();
    await finished;
    await expect(page.getByTestId("engine-frame")).toBeFocused();
    // Bild ab blättert, ohne dass vorher jemand ins Dokument klickt.
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageDown");
    await expect(page.getByTestId("pdf-position")).toHaveText("Seite 2 von 2");
  });
});

/** Was in der Seite benutzt wird, während das Dokument lädt, behält Fokus und Tasten (#475). */
test.describe("a document that finishes loading while the page is in use", () => {
  for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
    test(`leaves the file name to be typed on (${name})`, async ({ page }, testInfo) => {
      const finish = await openSlowly(page, testInfo, name);
      const title = page.getByRole("textbox", { name: "Dateiname" });
      const renames: unknown[] = [];
      page.on("request", (request) => {
        if (request.method() === "PATCH") renames.push(request.postDataJSON());
      });
      await title.fill("Ange");
      await finish();
      await page.waitForTimeout(1_000);
      await expect(title).toBeFocused();
      await page.keyboard.type("bot XYZ");
      expect(renames).toEqual([]);
      await page.keyboard.press("Enter");
      await expect.poll(() => renames).toEqual([{ name: `Angebot XYZ${name.slice(name.indexOf("."))}` }]);
      expect(await page.getByTestId("editor-status").getAttribute("data-modified")).toBe("false");
    });

    test(`leaves a menu open, and its entries lead into the document (${name})`, async ({
      page,
    }, testInfo) => {
      const finish = await openSlowly(page, testInfo, name);
      await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
      await finish();
      await page.waitForTimeout(1_000);
      await expect(page.getByRole("menu", { name: "Hilfe" })).toBeVisible();
      await page.getByRole("menuitem", { name: "Über Schreibzeug" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Schließen" }).first().click();
      await expect(page.getByTestId("engine-frame")).toBeFocused();
    });
  }

  for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
    test(`moves no entry of an open menu under the pointer (${name})`, async ({ page }, testInfo) => {
      const finish = await openSlowly(page, testInfo, name);
      const menuBar = page.getByRole("menubar");
      const entries = () =>
        menuBar
          .getByRole("menu")
          .locator('[role^="menuitem"]')
          .evaluateAll((all) => all.map((entry) => [entry.textContent, entry.getBoundingClientRect().top]));
      await menuBar.getByRole("menuitem", { name: "Datei", exact: true }).click();
      const file = await entries();
      // Mit offenem Menü wechselt schon der Zeiger zum nächsten.
      await menuBar.getByRole("menuitem", { name: "Hilfe", exact: true }).hover();
      await expect(page.getByRole("menu", { name: "Hilfe" })).toBeVisible();
      const help = await entries();
      await finish();
      await expect(page.getByRole("menu", { name: "Hilfe" })).toBeVisible();
      expect.soft(await entries()).toEqual(help);
      await menuBar.getByRole("menuitem", { name: "Datei", exact: true }).hover();
      await expect(page.getByRole("menu", { name: "Datei" })).toBeVisible();
      expect(await entries()).toEqual(file);
    });
  }

  test("shows the screen reader support as on while loading, when it is on", async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem("schreibzeug.screenreader", "on"));
    const finish = await openSlowly(page, testInfo, "hello.docx");
    await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
    const entry = page.getByRole("menuitemcheckbox", { name: /Screenreader/ });
    await expect(entry).toBeDisabled();
    await expect(entry).toHaveAttribute("aria-checked", "true");
    await finish();
    await expect(entry).toBeEnabled();
    await expect(entry).toHaveAttribute("aria-checked", "true");
  });

  test("takes the focus from a button that was clicked", async ({ page }, testInfo) => {
    const finish = await openSlowly(page, testInfo, "hello.docx");
    const help = page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true });
    await help.click();
    await help.click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await finish();
    await expect(page.getByTestId("engine-frame")).toBeFocused();
  });

  for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
    test(`leaves nothing on a button clicked open and closed with Escape (${name})`, async ({
      page,
    }, testInfo) => {
      const finish = await openSlowly(page, testInfo, name);
      await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Teilen", exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await finish();
      await expect(page.getByTestId("engine-frame")).toBeFocused();
    });
  }

  for (const key of ["Enter", "Escape"]) {
    test(`the PDF gets the focus when the file name is left with ${key} before the pages are there`, async ({
      page,
    }, testInfo) => {
      const showPages = await hold(page, "**/sdkjs/pdf/src/engine/drawingfile.wasm*");
      const finish = await openSlowly(page, testInfo, "formular.pdf");
      await page.getByRole("textbox", { name: "Dateiname" }).fill("Antrag");
      const finished = finish();
      // In der Entwicklung hängt React den Editor zweimal ein; der erste Rahmen geht gleich wieder.
      await expect(page.getByTestId("engine-frame")).toHaveCount(1);
      await engineInput(page).waitFor({ state: "attached" });
      await page.keyboard.press(key);
      await showPages();
      await finished;
      await expect(page.getByTestId("engine-frame")).toBeFocused();
      await page.keyboard.press("PageDown");
      await page.keyboard.press("PageDown");
      await expect(page.getByTestId("pdf-position")).toHaveText("Seite 2 von 2");
    });
  }

  for (const { how, close } of [
    { how: "Escape", close: (page: Page) => page.keyboard.press("Escape") },
    {
      how: "a second click",
      close: (page: Page) =>
        page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click(),
    },
  ]) {
    test(`the PDF gets the focus when a clicked menu is closed with ${how} before the pages are there`, async ({
      page,
    }, testInfo) => {
      const showPages = await hold(page, "**/sdkjs/pdf/src/engine/drawingfile.wasm*");
      const finish = await openSlowly(page, testInfo, "formular.pdf");
      await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
      const finished = finish();
      await expect(page.getByTestId("engine-frame")).toHaveCount(1);
      // Jetzt hat die Engine den Fokus einmal holen wollen; ein zweites Mal versucht sie es nicht.
      await engineInput(page).waitFor({ state: "attached" });
      await expect(page.getByRole("menu", { name: "Hilfe" })).toBeVisible();
      await close(page);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await showPages();
      await finished;
      await expect(page.getByTestId("engine-frame")).toBeFocused();
    });
  }

  test("goes back into the document from the toolbar once it is loaded", async ({ page }, testInfo) => {
    const finish = await openSlowly(page, testInfo, "hello.docx");
    await page.getByRole("textbox", { name: "Dateiname" }).focus();
    await finish();
    await page.getByRole("button", { name: "Fett", exact: true }).click();
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("weiter");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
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
