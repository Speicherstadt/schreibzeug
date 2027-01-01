import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, createFile, openAs, openDocument, openFileId, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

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

for (const kind of ["Notiz (Markdown)", "Textdatei"] as const)
  test(`F6 goes on through an older version, which can only be read (${kind})`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Neu");
    const text = page.getByTestId("text-editor").locator(".cm-content");
    // Erst mit einer zweiten Version ist die erste eine ältere.
    await text.click();
    await page.keyboard.type("Neuer Text");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
    await page.goto(`/edit/${openFileId(page)}?version=1`);
    await expect(text).toHaveAttribute("contenteditable", "false");
    // Der Text steht kurz vor den Tasten der Seite da; unter Last ging F6 sonst ins Leere.
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-status", "ready");
    await page.keyboard.press("F6");
    await expect(menuTitle(page)).toBeFocused();
    await page.keyboard.press("Shift+F6");
    await expect(text).toBeFocused();
    // Ohne Schreibmarke zeigt nur ein Ring, wo man ist.
    await expect(page.locator(".cm-scroller")).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("F6");
    await expect(menuTitle(page)).toBeFocused();
  });

test("a click into an older version scrolls with the arrow keys and shows neither ring nor caret", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Neu");
  const text = page.getByTestId("text-editor").locator(".cm-content");
  const status = page.getByTestId("editor-status");
  await text.click();
  await page.keyboard.insertText(Array.from({ length: 100 }, (_, line) => `Zeile ${line}`).join("\n"));
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status).toHaveAttribute("data-modified", "false");
  await page.keyboard.type("Mehr");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status).toHaveAttribute("data-modified", "false");
  await page.goto(`/edit/${openFileId(page)}?version=2`);
  await expect(text).toHaveAttribute("contenteditable", "false");

  await text.getByText("Zeile 3", { exact: true }).click();
  await expect(text).toBeFocused();
  for (const part of [text, page.locator(".cm-scroller")])
    await expect.soft(part).toHaveCSS("outline-style", "none", { timeout: 2000 });
  await expect.soft(page.locator(".cm-cursor").first()).toBeHidden({ timeout: 2000 });
  const scrolled = () => page.locator(".cm-scroller").evaluate((scroller) => scroller.scrollTop);
  await page.keyboard.press("ArrowDown");
  await expect.poll(scrolled).toBeGreaterThan(0);
  await page.keyboard.press("End");
  await expect.poll(scrolled).toBeGreaterThan(1000);
  await page.keyboard.press("Home");
  await expect.poll(scrolled).toBe(0);

  // Alles markieren und kopieren geht auch ohne die Tasten zum Schreiben.
  const copied = page.evaluate(
    () =>
      new Promise<string | undefined>((resolve) => {
        document.addEventListener("copy", (event) => resolve(event.clipboardData?.getData("text/plain")), {
          once: true,
        });
      }),
  );
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  expect((await copied)?.split("\n")).toHaveLength(100);
});

test("F6 closes an open menu of a note", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Neu");
  await menuTitle(page).click();
  await expect(page.getByRole("menu", { name: "Datei" })).toBeVisible();
  await page.keyboard.press("F6");
  await expect(page.getByRole("menu", { name: "Datei" })).toHaveCount(0);
  await expect(page.getByRole("toolbar").locator(":focus")).toHaveCount(1);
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

const addSheets = async (page: Page, count: number) => {
  const tabs = page.getByRole("tab");
  for (let added = 0; added < count; added++) {
    const before = await tabs.count();
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(before + 1);
  }
};

test("the tab with the focus is in view in a narrow window, afterwards the one of the sheet shown", async ({
  page,
}, testInfo) => {
  await openSheets(page, testInfo);
  await addSheets(page, 6);
  const tabs = page.getByRole("tab");
  await tabs.first().click();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 320, height: 640 });
  await tabs.first().focus();
  for (const [key, step] of [
    ["ArrowRight", 1],
    ["ArrowLeft", -1],
  ] as const)
    for (let moved = 1; moved < 8; moved++) {
      await page.keyboard.press(key);
      const tab = tabs.nth(step === 1 ? moved : 7 - moved);
      await expect(tab).toBeFocused();
      await expect(tab).toBeInViewport({ ratio: 0.98 });
    }
  await page.keyboard.press("End");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.98 });
  await page.setViewportSize({ width: 340, height: 640 });
  await expect(tabs.last()).toBeInViewport({ ratio: 0.98 });
  await page.keyboard.press("F6");
  await expect(engineInput(page)).toBeFocused();
  await expect(tabs.first()).toBeInViewport({ ratio: 0.98 });
});

test("another person changing the sheets leaves F6 on the tab of the sheet shown", async ({
  page,
  browser,
}, testInfo) => {
  await openSheets(page, testInfo);
  await addSheets(page, 1);
  const tabs = page.getByRole("tab");
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  const other = await openAs(browser, page.url(), testInfo);
  const theirs = other.page.getByRole("tab");
  await expect(theirs).toHaveCount(3);

  // Umbenannt behält der Reiter den Fokus.
  await tabs.last().focus();
  await page.keyboard.press("Home");
  await theirs.first().dblclick();
  await other.page.getByRole("dialog").getByRole("textbox").fill("Fremd");
  await other.page.keyboard.press("Enter");
  await expect(tabs.first()).toHaveText("Fremd");
  await expect(tabs.first()).toBeFocused();

  // Gelöscht rückt ein anderes Blatt nach; ein Halt für Tab bleibt, und F6 führt zum gezeigten Blatt.
  await other.page.getByRole("button", { name: "Blatt bearbeiten" }).click();
  await other.page.getByRole("menuitem", { name: "Löschen" }).click();
  await expect(tabs).toHaveCount(2);
  await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  await page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
  await page.keyboard.press("Shift+F6");
  await expect(page.getByRole("tab", { selected: true })).toBeFocused();
});

test("the focus stays on its sheet while another person deletes sheets", async ({
  page,
  browser,
}, testInfo) => {
  await openSheets(page, testInfo);
  await addSheets(page, 2);
  const tabs = page.getByRole("tab");
  const names = await tabs.allTextContents();
  const other = await openAs(browser, page.url(), testInfo);
  const theirs = other.page.getByRole("tab");
  await expect(theirs).toHaveCount(4);
  const theyDelete = async (name: string) => {
    await theirs.getByText(name, { exact: true }).click();
    await expect(other.page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    await other.page.getByRole("button", { name: "Blatt bearbeiten" }).click();
    await other.page.getByRole("menuitem", { name: "Löschen" }).click();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveCount(0);
  };
  const [first = "", second = "", third = "", last = ""] = names;

  // Ein Blatt davor fällt weg: Der Fokus bleibt auf demselben Blatt, nicht auf derselben Stelle.
  await page.getByRole("tab", { name: last, exact: true }).click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await tabs.last().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: third, exact: true })).toBeFocused();
  await theyDelete(first);
  await expect(page.getByRole("tab", { name: third, exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: third, exact: true })).toHaveAttribute("tabindex", "0");

  // Das Blatt mit dem Fokus fällt weg: Er geht auf den Reiter des gezeigten Blatts, nicht verloren.
  await theyDelete(third);
  await expect(tabs).toHaveText([second, last]);
  await expect(page.getByRole("tab", { selected: true })).toBeFocused();
});

test("Alt, Ctrl and Meta with an arrow key stay the browser's in the tabs", async ({ page }, testInfo) => {
  await openSheets(page, testInfo);
  const first = page.getByRole("tab").first();
  await first.focus();
  // Alt+Pfeil links ist im Browser „Zurück“; hier nur, ob die Leiste die Taste an sich nimmt.
  const taken = await first.evaluate((tab) =>
    [{ altKey: true }, { ctrlKey: true }, { metaKey: true }].map(
      (held) =>
        !tab.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true, ...held }),
        ),
    ),
  );
  expect(taken).toEqual([false, false, false]);
  await expect(first).toBeFocused();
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
