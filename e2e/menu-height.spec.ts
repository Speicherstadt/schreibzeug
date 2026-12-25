import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openOwnFolder,
  rowMenuButton,
  upload,
} from "./app";

/** Ein Menü endet dort, wo man es noch sieht, und scrollt selbst, statt die Seite zu schieben (#425). */

const barMenus = ":is([role=menubar], [role=toolbar]):visible button[aria-haspopup]:visible:enabled";
const panelOf = (button: Locator) => button.locator("xpath=following-sibling::*[1]");

/** Was an einem offenen Menü nicht stimmt; leer, wenn man alles sieht oder im Menü hinscrollen kann. */
const troubleOf = (panel: Locator) =>
  panel.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const trouble: string[] = [];
    if (box.left < 0 || box.right > clientWidth) trouble.push(`quer: ${box.left} bis ${box.right}`);
    if (box.top < 0 || box.bottom > clientHeight) trouble.push(`hoch: ${box.top} bis ${box.bottom}`);
    // Ein Rand nach innen versetzt: Dort muss überall das Menü selbst liegen, nichts davor und nichts abgeschnitten.
    for (const x of [box.left + 12, box.right - 12])
      for (const y of [box.top + 12, box.bottom - 12])
        if (!node.contains(document.elementFromPoint(x, y)))
          trouble.push(`verdeckt bei ${Math.round(x)}, ${Math.round(y)}`);
    if (document.documentElement.scrollHeight > clientHeight) trouble.push("die Seite scrollt");
    if (node.scrollWidth > node.clientWidth) trouble.push("das Menü scrollt quer");
    // Passt nicht alles hinein, steht unten ein angeschnittener Eintrag: Er zeigt, dass es weitergeht.
    if (node.scrollHeight > node.clientHeight) {
      // Durch Schrift oder Bild geschnitten: Zwischen zwei Zeilen sähe der Eintrag vollständig aus.
      const parts = [...node.querySelectorAll("button")].flatMap((entry) => {
        const range = document.createRange();
        range.selectNodeContents(entry);
        return [...range.getClientRects()];
      });
      const isCut = parts.some(({ top, bottom }) => top < box.bottom - 3 && bottom > box.bottom + 3);
      if (!isCut) trouble.push("nichts zeigt, dass es weitergeht");
    }
    return trouble;
  });

const newFile = async (page: Page, testInfo: TestInfo, kind: "Dokument" | "Tabelle" | "Präsentation") => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Neu");
  await expectEditorReady(page, errors);
};

/** Die Schriftgröße in den Einstellungen des Browsers: Anders als an `html` zählt sie auch für die Breakpoints. */
const largeType = async (page: Page) => {
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe("32px");
};

for (const kind of ["Dokument", "Tabelle", "Präsentation"] as const)
  test(`every menu ends inside the window (${kind})`, async ({ page }, testInfo) => {
    await newFile(page, testInfo, kind);
    for (const [width, height] of [
      [1280, 600],
      [375, 667],
      [667, 375],
    ] as const) {
      await page.setViewportSize({ width, height });
      const tools = page.getByRole("button", { name: "Werkzeuge", exact: true });
      if ((await tools.isVisible()) && (await tools.getAttribute("aria-expanded")) === "false")
        await tools.click();
      const buttons = page.locator(barMenus);
      await expect(buttons.first()).toBeVisible();
      for (const button of await buttons.all()) {
        const label = (await button.getAttribute("aria-label")) ?? (await button.textContent());
        await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "true");
        expect.soft(await troubleOf(panelOf(button)), `${label}, ${width} × ${height}`).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(button).toHaveAttribute("aria-expanded", "false");
      }
    }
  });

test("the wheel and the keyboard reach the last entry of a long menu, the page stays", async ({
  page,
}, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  await page.setViewportSize({ width: 1280, height: 600 });
  const button = page.getByRole("menubar").getByRole("menuitem", { name: "Format", exact: true });
  await button.click();
  const entries = page.getByRole("menu", { name: "Format", exact: true }).locator("[role^=menuitem]");
  await expect(entries.last()).not.toBeInViewport();
  await entries.first().hover();
  // Weiter, als das Menü lang ist: Der Rest darf nicht bei der Seite ankommen.
  for (let turn = 0; turn < 5; turn++) await page.mouse.wheel(0, 300);
  await expect(entries.last()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Escape");
  await button.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(entries.last()).toBeFocused();
  await expect(entries.last()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Home");
  await expect(entries.first()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("turning the phone keeps a long menu inside, and a swipe reaches its last entry", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL ?? "",
    locale: "de-DE",
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await newFile(page, testInfo, "Dokument");
  await page.getByRole("button", { name: "Werkzeuge", exact: true }).tap();
  const button = page.getByRole("menubar").getByRole("menuitem", { name: "Format", exact: true });
  await button.tap();
  const panel = panelOf(button);
  for (const [width, height] of [
    [375, 667],
    [568, 320],
    [375, 667],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => troubleOf(panel), `${width} × ${height}`).toEqual([]);
  }
  const box = await panel.boundingBox();
  if (!box) throw new Error("Das Menü ist nicht zu sehen.");
  const touch = await context.newCDPSession(page);
  const at = (y: number) => [{ x: box.x + box.width / 2, y }];
  const [from, to] = [box.y + box.height - 30, box.y + 30];
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) });
  for (let step = 1; step <= 10; step++)
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: at(from + ((to - from) * step) / 10),
    });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(panel.locator("[role^=menuitem]").last()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await context.close();
});

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

for (const { width, height, large } of [
  { width: 768, height: 900, large: true },
  { width: 360, height: 740, large: true },
  { width: 740, height: 360, large: false },
  { width: 667, height: 375, large: false },
  { width: 414, height: 600, large: false },
  { width: 320, height: 568, large: false },
])
  test(`the menus of the file list are not cut off (${width} × ${height}${large ? ", type twice as large" : ""})`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["hello.docx", "preise.xlsx"]) await upload(page, testFile(name), name);
    await page.setViewportSize({ width, height });
    if (large) await largeType(page);
    for (const button of [
      page.getByRole("button", { name: /^Sortieren/ }),
      rowMenuButton(page, "hello.docx"),
      rowMenuButton(page, "preise.xlsx"),
    ]) {
      // Ab einer gewissen Breite sortieren die Spaltenköpfe, ohne Menü.
      if (!(await button.isVisible())) continue;
      const label = await button.getAttribute("aria-label");
      await button.click();
      expect.soft(await troubleOf(panelOf(button)), `${label}`).toEqual([]);
      await page.keyboard.press("Escape");
    }
  });

/** Wie viel von einem Eintrag zu sehen ist, von 0 bis 1; ohne das, was Menü, `<main>` oder Fenster abschneiden. */
const seenOf = (entry: Locator) =>
  entry.evaluate(
    (node) =>
      new Promise<number>((resolve) => {
        const observer = new IntersectionObserver(([seen]) => {
          observer.disconnect();
          resolve(Math.round((seen?.intersectionRatio ?? 0) * 100) / 100);
        });
        observer.observe(node);
      }),
  );

for (const { width, height, large } of [
  { width: 320, height: 568, large: true },
  { width: 667, height: 375, large: false },
])
  test(`the keyboard shows every entry of a row's menu (${width} × ${height}${large ? ", type twice as large" : ""})`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, testFile("hello.docx"), "hello.docx");
    await page.setViewportSize({ width, height });
    if (large) await largeType(page);
    await rowMenuButton(page, "hello.docx").press("ArrowDown");
    const entries = page.getByRole("menu", { name: "Aktionen für hello.docx" }).locator("[role^=menuitem]");
    for (const entry of await entries.all()) {
      await expect(entry).toBeFocused();
      expect.soft(await seenOf(entry), `${await entry.textContent()}`).toBe(1);
      await page.keyboard.press("ArrowDown");
    }
  });

test("a menu that just fits is not shortened", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await page.setViewportSize({ width: 375, height: 667 });
  for (const button of [
    page.getByRole("button", { name: /^Sortieren/ }),
    rowMenuButton(page, "hello.docx"),
  ]) {
    await button.click();
    const entries = panelOf(button).locator("[role^=menuitem]");
    for (const entry of await entries.all()) expect.soft(await seenOf(entry)).toBe(1);
    await page.keyboard.press("Escape");
  }
});

test("where no entry would fit, the page scrolls to the menu's end", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.setViewportSize({ width: 667, height: 375 });
  await largeType(page);
  await page.getByRole("button", { name: "Neu", exact: true }).press("ArrowDown");
  await page.keyboard.press("End");
  const last = page.getByRole("menu", { name: "Neu", exact: true }).locator("[role^=menuitem]").last();
  await expect(last).toBeFocused();
  expect(await seenOf(last)).toBeGreaterThan(0.7);
});

for (const { width, height, large } of [
  { width: 667, height: 375, large: false },
  { width: 1280, height: 420, large: true },
])
  test(`the slide layouts stay in the window when opened first (${width} × ${height}${large ? ", type twice as large" : ""})`, async ({
    page,
  }, testInfo) => {
    await newFile(page, testInfo, "Präsentation");
    await page.setViewportSize({ width, height });
    if (large) await largeType(page);
    const button = page.getByRole("toolbar").getByRole("button", { name: "Layout", exact: true });
    await button.click();
    // Die Vorschaubilder haben ihre Höhe erst, wenn sie geladen sind.
    await expect
      .poll(() =>
        panelOf(button).evaluate((node) =>
          [...node.querySelectorAll("img")].every((image) => image.naturalWidth > 0),
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        panelOf(button).evaluate((node) => {
          const { top, bottom } = node.getBoundingClientRect();
          return top >= 0 && bottom <= document.documentElement.clientHeight;
        }),
      )
      .toBe(true);
  });

test("the context menu stays in a narrow window with type twice as large", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.setViewportSize({ width: 320, height: 568 });
  await largeType(page);
  const frame = page.getByTestId("engine-frame");
  const area = await frame.boundingBox();
  if (!area) throw new Error("Das Dokument ist nicht zu sehen.");
  await page.mouse.click(area.x + area.width / 2, area.y + area.height / 2, { button: "right" });
  const menu = page.getByRole("menu").last();
  await expect(menu).toBeVisible();
  expect(await troubleOf(menu.locator("xpath=.."))).toEqual([]);
});
