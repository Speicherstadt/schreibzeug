import { readFileSync } from "node:fs";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, row, rowMenuButton, upload } from "./app";
import { largeType, newFile, panelOf, testFile, troubleOf } from "./menus";
import { test } from "./test";

/** Ein gekürztes Menü bleibt bedienbar, wenn sich das Fenster ändert oder dahinter etwas scrollt (#425). */

const manyFiles = async (page: Page, testInfo: TestInfo, names: string) => {
  await openOwnFolder(page, testInfo);
  const buffer = readFileSync(testFile("hello.docx"));
  for (const letter of names) {
    const name = `${letter}.docx`;
    await page
      .getByTestId("upload-input")
      .setInputFiles({ name, mimeType: "application/octet-stream", buffer });
    await expect(row(page, name)).toBeVisible();
  }
};

test("a menu opened with the keyboard is seen when its button was scrolled away", async ({
  page,
}, testInfo) => {
  await manyFiles(page, testInfo, "abcdefg");
  await page.setViewportSize({ width: 740, height: 360 });
  const button = rowMenuButton(page, "a.docx");
  await button.focus();
  await page.locator("main").evaluate((main) => main.scrollTo(0, main.scrollHeight));
  await expect(button).not.toBeInViewport();
  await page.keyboard.press("ArrowDown");
  await expect(button).toBeInViewport({ ratio: 1 });
  expect(await troubleOf(panelOf(button))).toEqual([]);
});

const formatMenu = async (page: Page, testInfo: TestInfo) => {
  await newFile(page, testInfo, "Dokument");
  await page.setViewportSize({ width: 1280, height: 600 });
  const button = page.getByRole("menubar").getByRole("menuitem", { name: "Format", exact: true });
  return { button, last: panelOf(button).locator("[role^=menuitem]").last() };
};

test("the focused entry stays in view when the window gets lower", async ({ page }, testInfo) => {
  const { button, last } = await formatMenu(page, testInfo);
  await button.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 400 });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1, timeout: 3000 });
});

test("the context menu stays in a window that gets lower", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 }, button: "right" });
  const panel = page.getByRole("menu", { name: "Kontextmenü" }).locator("xpath=..");
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 240 });
  await expect.poll(() => troubleOf(panel), { timeout: 3000 }).toEqual([]);
});

test("a shortened menu with entries of two lines is cut through a line", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
  await largeType(page);
  for (const name of ["Format", "Überprüfen"]) {
    const button = page.getByRole("menubar").getByRole("menuitem", { name, exact: true });
    for (let height = 740; height >= 640; height -= 20) {
      await page.setViewportSize({ width: 320, height });
      await button.click();
      const trouble = await troubleOf(panelOf(button));
      expect.soft(trouble, `${name}, ${height} px`).not.toContain("nichts zeigt, dass es weitergeht");
      await page.keyboard.press("Escape");
    }
  }
});

test("the wheel in a shortened row menu does not scroll the list behind it", async ({ page }, testInfo) => {
  await manyFiles(page, testInfo, "abcdefg");
  await page.setViewportSize({ width: 740, height: 300 });
  const button = rowMenuButton(page, "a.docx");
  await button.click();
  const panel = panelOf(button);
  expect(await panel.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  const scrolled = () => page.locator("main").evaluate((main) => main.scrollTop);
  const before = await scrolled();
  await panel.hover();
  // Einzelne Drehungen mit Pause: In einem Zug bliebe der Browser ohnehin beim Menü.
  for (let turn = 0; turn < 4; turn++) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
  }
  await expect(panel.locator("[role^=menuitem]").last()).toBeInViewport({ ratio: 1 });
  expect(await scrolled()).toBe(before);
});

test("the focus ring of an entry is not cut off in a shortened menu", async ({ page }, testInfo) => {
  const { button } = await formatMenu(page, testInfo);
  await button.press("ArrowDown");
  const count = await panelOf(button).locator("[role^=menuitem]:enabled").count();
  for (let step = 0; step < count; step++) {
    const room = await panelOf(button).evaluate((panel) => {
      const entry = document.activeElement?.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      return entry ? Math.min(entry.top - box.top, box.bottom - entry.bottom) - panel.clientTop : -1;
    });
    expect.soft(room, `Eintrag ${step + 1}`).toBeGreaterThanOrEqual(4);
    await page.keyboard.press("ArrowDown");
  }
});

test("turning the phone keeps the focused entry of the context menu in view", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId("engine-frame").click({ position: { x: 160, y: 200 }, button: "right" });
  const menu = page.getByRole("menu", { name: "Kontextmenü" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("End");
  const last = menu.locator("[role^=menuitem]").last();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1, timeout: 3000 });
});

test("turning the phone keeps the menu of a row further down in the window", async ({ page }, testInfo) => {
  await manyFiles(page, testInfo, "abcde");
  await page.setViewportSize({ width: 375, height: 667 });
  const button = rowMenuButton(page, "e.docx");
  await button.click();
  const menu = page.getByRole("menu", { name: "Aktionen für e.docx" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 667, height: 375 });
  // Das Panel um das Menü ist ein Rand mehr; es endet im Fenster, und der Knopf, zu dem es gehört, ist zu sehen.
  await expect
    .poll(() =>
      menu.locator("xpath=..").evaluate((panel) => {
        const { top, bottom } = panel.getBoundingClientRect();
        const main = panel.closest("main")?.getBoundingClientRect();
        return top >= (main?.top ?? 0) && bottom <= document.documentElement.clientHeight;
      }),
    )
    .toBe(true);
  await expect(button).toBeInViewport({ ratio: 1 });
});
