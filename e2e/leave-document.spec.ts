import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";

/**
 * Mit der Tastatur aus dem Dokument und zurück, dort wo es eng ist: im schmalen Fenster, wie es am Handy
 * oder bei 400 % Zoom entsteht (WCAG 2.1.2, #324), und nach der Maus, wo der Fokusring fehlte (2.4.7,
 * #326). Den Weg am breiten Bildschirm prüft accessibility.spec.ts.
 */

const FILES = ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"];

const frame = (page: Page) => page.getByTestId("engine-frame");
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const menuTitle = (page: Page, name: string) =>
  page.getByRole("menubar").getByRole("menuitem", { name, exact: true });
const tools = (page: Page) => page.getByRole("button", { name: "Werkzeuge", exact: true });
/** In der Tabelle liegt zwischen Werkzeugleiste und Dokument noch die Blattleiste (#377). */
const sheetTab = (page: Page) => page.getByRole("tab", { selected: true });
const hasSheets = (name: string) => name.endsWith(".xlsx");
const contextMenu = (page: Page) => page.getByRole("menu", { name: "Kontextmenü" });

const open = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
  return errors;
};

/** Ob das Element den Fokus hat und man es sieht: ein Umriss, der gezeichnet wird. */
const hasRing = (target: Locator) =>
  target.evaluate((element) => {
    const { outlineStyle, outlineWidth } = getComputedStyle(element);
    return (
      element.matches(":focus-visible") && outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0
    );
  });

const expectRing = async (target: Locator) => {
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  expect(await hasRing(target)).toBe(true);
};

for (const name of FILES)
  test(`in a narrow window F6 leads out of ${name} and back`, async ({ page }, testInfo) => {
    const errors = await open(page, testInfo, name);
    for (const width of [320, 639]) {
      await page.setViewportSize({ width, height: 640 });
      // Schmal geöffnet, wie am Handy.
      await page.reload();
      await expectEditorReady(page, errors);
      await frame(page).click({ position: { x: 100, y: 120 } });
      await expect(engineInput(page)).toBeFocused();
      const stops = hasSheets(name) ? [tools(page), sheetTab(page)] : [tools(page)];
      for (const { key, way } of [
        { key: "F6", way: stops },
        { key: "Shift+F6", way: [...stops].reverse() },
      ]) {
        for (const stop of way) {
          await page.keyboard.press(key);
          await expectRing(stop);
        }
        await page.keyboard.press(key);
        await expect(engineInput(page)).toBeFocused();
      }
    }
    // Ab 640 px stehen Menüs und Werkzeugleiste da, und F6 geht hindurch.
    await page.setViewportSize({ width: 640, height: 640 });
    await page.keyboard.press("F6");
    await expectRing(menuTitle(page, "Datei"));
    await page.keyboard.press("F6");
    await expectRing(page.getByRole("toolbar").first().locator("button:focus"));
    await page.keyboard.press("F6");
    if (hasSheets(name)) {
      await expectRing(sheetTab(page));
      await page.keyboard.press("F6");
    }
    await expect(engineInput(page)).toBeFocused();
  });

test("at 320 px a menu and saving work with the keyboard alone, and typing goes on at the cursor", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const fileId = openFileId(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await frame(page).click({ position: { x: 100, y: 120 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Eins");

  await page.keyboard.press("F6");
  await expect(tools(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("F6");
  await expectRing(menuTitle(page, "Datei"));
  for (
    let i = 0;
    i < 10 && !(await menuTitle(page, "Format").evaluate((title) => title === document.activeElement));
    i++
  )
    await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemcheckbox", { name: /^Fett/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("Zwei ");

  // Mit offenen Werkzeugen wie am breiten Bildschirm: Menüs, Werkzeugleiste, Dokument.
  await page.keyboard.press("F6");
  await expect(menuTitle(page, "Datei")).toBeFocused();
  await page.keyboard.press("F6");
  await expect(page.getByRole("toolbar").first().locator("button:focus")).toHaveCount(1);
  await page.keyboard.press("F6");
  await expect(engineInput(page)).toBeFocused();
  // F6 führt an den Cursor zurück, nicht nur ins Dokument.
  await page.keyboard.type("Drei ");

  await page.keyboard.press("F6");
  const saveButton = page.getByRole("button", { name: "Speichern", exact: true });
  for (let i = 0; i < 10 && !(await saveButton.evaluate((button) => button === document.activeElement)); i++)
    await page.keyboard.press("Shift+Tab");
  await expect(saveButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  const xml = await storedXml(page, fileId);
  expect(paragraphTexts(xml).join("|")).toContain("EinsZwei Drei ");
  expect(xml).toMatch(/<w:b\/>.*Zwei /s);
});

for (const name of FILES)
  test(`after a click on the toolbar, F6 shows where the focus is in ${name}`, async ({ page }, testInfo) => {
    await open(page, testInfo, name);
    const toolbar = page.getByRole("toolbar").first();
    // Ohne Folgen für das Dokument: der erste Knopf, der einen Zustand zeigt („Fett“, „Auswählen“).
    const button = toolbar.locator("button[aria-pressed]:not(:disabled)").first();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const { key, target } of [
        { key: "F6", target: menuTitle(page, "Datei") },
        { key: "Shift+F6", target: hasSheets(name) ? sheetTab(page) : toolbar.locator("button:focus") },
      ]) {
        await button.click();
        await frame(page).click({ position: { x: 640, y: 210 } });
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press(key);
        await expectRing(target);
      }
    }
    // Mit der Maus bleibt es ohne Ring.
    await menuTitle(page, "Datei").click();
    await expect(page.getByRole("menu", { name: "Datei" })).toBeVisible();
    expect(await hasRing(menuTitle(page, "Datei"))).toBe(false);
  });

for (const { name, key } of [
  { name: "hello.docx", key: "Shift+F10" },
  { name: "vortrag.pptx", key: "Shift+F10" },
  // Umschalt+F10 öffnet in der Tabelle nichts, die Menütaste schon (sdkjs cell/view/EventsController.js, 93).
  { name: "preise.xlsx", key: "ContextMenu" },
])
  test(`the context menu of ${name} shows the focus when a key opened it, not after a right click`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, name);
    const first = contextMenu(page).getByRole("menuitem").first();
    await frame(page).click({ position: { x: 640, y: 210 } });
    await page.keyboard.press(key);
    await expectRing(first);
    await page.keyboard.press("Escape");
    await expect(contextMenu(page)).toHaveCount(0);

    await frame(page).click({ position: { x: 500, y: 210 }, button: "right" });
    await expect(first).toBeFocused();
    expect(await hasRing(first)).toBe(false);
  });

for (const width of [320, 1280])
  test(`at ${width} px F6 closes an open context menu and leaves the focus in sight`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await page.setViewportSize({ width, height: 640 });
    await frame(page).click({ position: { x: 100, y: 120 } });
    await page.keyboard.press("Shift+F10");
    await expect(contextMenu(page).getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("F6");
    await expect(contextMenu(page)).toHaveCount(0);
    await expectRing(width < 640 ? tools(page) : menuTitle(page, "Datei"));
  });

for (const key of ["Control+f", "Control+h"])
  test(`${key} closes an open context menu`, async ({ page }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await frame(page).click({ position: { x: 500, y: 210 }, button: "right" });
    await expect(contextMenu(page).getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press(key);
    await expect(page.getByRole("search").getByLabel("Suchen", { exact: true })).toBeFocused();
    await expect(contextMenu(page)).toHaveCount(0);
  });

test("a click on the edge of the context menu, beside its entries, leaves it open", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await frame(page).click({ position: { x: 500, y: 210 }, button: "right" });
  await expect(contextMenu(page).getByRole("menuitem").first()).toBeFocused();
  // Der Innenabstand um die Einträge: Der Fokus verlässt den Eintrag, geht aber nirgends hin.
  await contextMenu(page)
    .locator("..")
    .click({ position: { x: 40, y: 4 } });
  await expect(page.locator("body")).toBeFocused();
  await expect(contextMenu(page)).toBeVisible();
});
