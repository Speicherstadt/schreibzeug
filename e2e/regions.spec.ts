import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, createFile, openDocument, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { formulaBar, goTo } from "./sheet";

/** F6 führt aus Notizen und zur Blattleiste, die Pfeiltasten gehen durch die Reiter (#377). */

const menuTitle = (page: Page) =>
  page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true });
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const xlsx = join(import.meta.dirname, "../test-files/preise.xlsx");

for (const { kind, stops } of [
  { kind: "Notiz (Markdown)", stops: ["menus", "toolbar"] },
  { kind: "Textdatei", stops: ["menus"] },
] as const)
  test(`F6 leads out of the text and back to the cursor (${kind})`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Neu");
    const text = page.getByTestId("text-editor").locator(".cm-content");
    await text.click();
    await page.keyboard.type("Anfang Ende");
    for (const _ of " Ende") await page.keyboard.press("ArrowLeft");
    const expectStop = async (stop: "menus" | "toolbar") => {
      if (stop === "menus") await expect(menuTitle(page)).toBeFocused();
      else await expect(page.getByRole("toolbar").locator(":focus")).toHaveCount(1);
    };
    for (const stop of stops) {
      await page.keyboard.press("F6");
      await expectStop(stop);
    }
    await page.keyboard.press("F6");
    await expect(text).toBeFocused();
    await page.keyboard.type(" Mitte");
    await expect(text).toHaveText("Anfang Mitte Ende");
    for (const stop of [...stops].reverse()) {
      await page.keyboard.press("Shift+F6");
      await expectStop(stop);
    }
    await page.keyboard.press("Shift+F6");
    await expect(text).toBeFocused();
  });

test("the keys of a note are listed with F6", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Neu");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Tastenkürzel/ }).click();
  await expect(page.getByRole("dialog")).toContainText("F6");
});

const openSheets = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, xlsx, "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
};

test("F6 goes from the toolbar to the tab of the sheet in view and on into the cell", async ({
  page,
}, testInfo) => {
  await openSheets(page, testInfo);
  const tabs = page.getByRole("tab");
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  const inToolbar = page.getByRole("toolbar").locator(":focus");
  await page.keyboard.press("F6");
  await expect(menuTitle(page)).toBeFocused();
  await page.keyboard.press("F6");
  await expect(inToolbar).toHaveCount(1);
  await page.keyboard.press("F6");
  await expect(tabs.last()).toBeFocused();
  await page.keyboard.press("F6");
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.press("Shift+F6");
  await expect(tabs.last()).toBeFocused();
  await page.keyboard.press("Shift+F6");
  await expect(inToolbar).toHaveCount(1);
});

test("the arrow keys go along the tabs, Enter and Space change the sheet", async ({ page }, testInfo) => {
  await openSheets(page, testInfo);
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await tabs.first().click();
  await goTo(page, "A1");
  const onFirst = await formulaBar(page).inputValue();
  await page.keyboard.press("Shift+F6");
  await expect(tabs.first()).toBeFocused();
  for (const [key, index] of [
    ["ArrowRight", 1],
    ["ArrowRight", 2],
    ["ArrowRight", 0],
    ["ArrowLeft", 2],
    ["Home", 0],
    ["End", 2],
    ["ArrowLeft", 1],
  ] as const) {
    await page.keyboard.press(key);
    await expect(tabs.nth(index), key).toBeFocused();
    // Nur der Fokus geht mit, das Blatt bleibt.
    await expect(tabs.first(), key).toHaveAttribute("aria-selected", "true");
  }
  await page.keyboard.press("Enter");
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(1)).toBeFocused();
  await expect(formulaBar(page)).not.toHaveValue(onFirst);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(formulaBar(page)).toHaveValue(onFirst);
});

test("the tabs are one stop for Tab, beside adding and editing a sheet", async ({ page }, testInfo) => {
  await openSheets(page, testInfo);
  const tabs = page.getByRole("tab");
  await page.getByRole("button", { name: "Blatt hinzufügen" }).focus();
  await page.keyboard.press("Tab");
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Blatt bearbeiten" })).toBeFocused();
  // Zurück geht es auf den Reiter des gezeigten Blatts, dann heraus.
  await page.keyboard.press("Shift+Tab");
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Blatt hinzufügen" })).toBeFocused();
});

/** preise.xlsx mit verborgenem zweitem Blatt. */
const withHiddenSheet = () => {
  const parts = unzipSync(readFileSync(xlsx));
  const workbook = strFromU8(parts["xl/workbook.xml"] ?? new Uint8Array());
  const hidden = workbook.replace(/(<sheet [^>]*name="Notizen")/, '$1 state="hidden"');
  expect(hidden).not.toBe(workbook);
  return Buffer.from(zipSync({ ...parts, "xl/workbook.xml": strToU8(hidden) }));
};

test("the arrow keys pass over a hidden sheet", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await page.getByTestId("upload-input").setInputFiles({
    name: "verborgen.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: withHiddenSheet(),
  });
  await openDocument(page, "verborgen.xlsx", errors);
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await tabs.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.last()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.first()).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the focus on a tab can be seen (${colorScheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await openSheets(page, testInfo);
    await page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
    await page.keyboard.press("Shift+F6");
    const tab = page.getByRole("tab", { selected: true });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveCSS("outline-style", "solid");
    await expect(tab).toHaveCSS("outline-width", "2px");
    await expect(tab).toHaveCSS(
      "outline-color",
      colorScheme === "light" ? "rgb(9, 9, 11)" : "rgb(250, 250, 250)",
    );
    expect(await violations(page)).toEqual([]);
  });
