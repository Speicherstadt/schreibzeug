import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, openAs, openDocument, openOwnFolder, upload } from "./app";
import { test } from "./test";

/** Wohin Fokus und Mausklick in der Blattleiste gehen, wenn sie scrollt oder jemand anderes die Blätter ändert (#377). */

const xlsx = join(import.meta.dirname, "../test-files/preise.xlsx");
const tabs = (page: Page) => page.getByRole("tab");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

/** preise.xlsx mit so vielen Blättern, das erste ist zu sehen. */
const openSheets = async (page: Page, testInfo: TestInfo, sheets = 2) => {
  await openOwnFolder(page, testInfo);
  await upload(page, xlsx, "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  for (let count = 3; count <= sheets; count++) {
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs(page)).toHaveCount(count);
  }
  await tabs(page).first().click();
  await expect(tabs(page).first()).toHaveAttribute("aria-selected", "true");
};

const openTheirs = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const other = await openAs(browser, page.url(), testInfo);
  await expect(tabs(other.page)).toHaveCount(await tabs(page).count());
  return other.page;
};

const keyboardToLast = async (page: Page) => {
  await page.getByRole("button", { name: "Blatt hinzufügen" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await expect(tabs(page).last()).toBeFocused();
};

test("a mouse click on a tab after the keyboard opens that sheet", async ({ page }, testInfo) => {
  await openSheets(page, testInfo, 8);
  await page.setViewportSize({ width: 400, height: 640 });
  await keyboardToLast(page);
  const target = tabs(page).nth(6);
  await expect(target).toBeInViewport({ ratio: 0.9 });
  // So lange drückt eine Hand die Taste; die Leiste darf den Reiter dabei nicht wegrücken.
  await target.click({ delay: 100 });
  await expect(target).toHaveAttribute("aria-selected", "true");
});

test("a click on a tab that is cut off opens it", async ({ page }, testInfo) => {
  await openSheets(page, testInfo, 8);
  await page.setViewportSize({ width: 320, height: 640 });
  const box = await page.getByRole("tablist").boundingBox();
  if (!box) throw new Error("no tab list");
  const edge = { x: box.x + box.width - 4, y: box.y + box.height / 2 };
  const name = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, edge);
  await page.mouse.click(edge.x, edge.y, { delay: 150 });
  await expect(tab(page, name ?? "")).toHaveAttribute("aria-selected", "true");
});

test("the focus goes to the sheet shown when its sheet is deleted while the window is away", async ({
  page,
  browser,
}, testInfo) => {
  await openSheets(page, testInfo, 3);
  const other = await openTheirs(page, browser, testInfo);
  await keyboardToLast(page);
  const name = (await tabs(page).last().textContent()) ?? "";
  // Wie der Browser es meldet, wenn nur das Fenster den Fokus verliert: Der Reiter bleibt `activeElement`.
  await tabs(page)
    .last()
    .evaluate((element) => {
      element.dispatchEvent(new FocusEvent("blur"));
      element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  await tab(other, name).click();
  await expect(tab(other, name)).toHaveAttribute("aria-selected", "true");
  await other.getByRole("button", { name: "Blatt bearbeiten" }).click();
  await other.getByRole("menuitem", { name: "Löschen" }).click();
  await expect(tab(page, name)).toHaveCount(0);
  await expect(tabs(page).first()).toBeFocused();
});

test("Enter opens the focused sheet after another person adds one before it", async ({
  page,
  browser,
}, testInfo) => {
  await openSheets(page, testInfo, 3);
  const other = await openTheirs(page, browser, testInfo);
  await keyboardToLast(page);
  const name = (await tabs(page).last().textContent()) ?? "";
  await tabs(other).first().click();
  await other.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(tabs(page)).toHaveCount(4);
  await expect(tab(page, name)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
});

test("a click on the edge of a menu leaves it open", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  const box = await page.locator("[data-panel]").boundingBox();
  if (!box) throw new Error("no menu");
  await page.mouse.click(box.x + 3, box.y + 3);
  await expect(page.getByRole("menu", { name: "Neu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Neu" })).toHaveCount(0);
});

for (const { opener, region, key } of [
  { opener: "Diagramm", region: "toolbar", key: "F6" },
  { opener: "Blatt bearbeiten", region: "navigation", key: "Shift+F6" },
] as const)
  test(`${key} closes the open menu ${opener}`, async ({ page }, testInfo) => {
    await openSheets(page, testInfo);
    const button = page.getByRole(region).getByRole("button", { name: opener, exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press(key);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    if (key === "F6") await expect(tabs(page).first()).toBeFocused();
    else await expect(page.getByRole("toolbar").locator(":focus")).toHaveCount(1);
  });
