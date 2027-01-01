import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { credentialsFor, rowAction, signUp, upload } from "./app";
import { test } from "./test";

/** Die Dateilisten neben der Seitenleiste, wo weniger Platz ist, als das Fenster breit ist. */

const NAME = "hello.docx";
const helloDocx = join(import.meta.dirname, "../test-files", NAME);

/** Anna mit einer eigenen Datei, einer im Papierkorb und einer, die Ben mit ihr geteilt hat. */
const withFilesInEveryList = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  const context = await browser.newContext();
  const ben = await context.newPage();
  await signUp(ben, { ...anna, name: "Ben Krämer", email: anna.email.replace("@", "-ben@") });
  await ben.goto("/");
  await upload(ben, helloDocx, NAME);
  const id = await ben.locator("tr[data-id]").getAttribute("data-id");
  const shared = await ben.request.put(`/api/nodes/${id}/shares`, {
    data: { email: anna.email, role: "edit" },
  });
  expect(shared.ok(), await shared.text()).toBe(true);
  await context.close();

  await page.goto("/");
  await upload(page, helloDocx, NAME);
  await rowAction(page, NAME, "In den Papierkorb");
  await expect(page.locator("tr[data-id]")).toHaveCount(0);
  await upload(page, helloDocx, NAME);
};

/** Wie viel vom Namen in seiner Zelle zu sehen ist, von 0 bis 1. */
const visibleShare = (page: Page, text = NAME) =>
  page
    .locator("tr[data-id]")
    .first()
    .getByText(text, { exact: true })
    .evaluate((name) => {
      const cell = name.closest("td")?.getBoundingClientRect();
      const { left, right } = name.getBoundingClientRect();
      return Math.max(0, Math.min(right, cell?.right ?? 0) - left) / name.scrollWidth;
    });

test("every list shows the whole of a short name, however wide the window", async ({
  page,
  browser,
}, testInfo) => {
  await withFilesInEveryList(page, browser, testInfo);
  for (const path of ["/", "/recent", "/shared", "/trash", "/search?q=hello"]) {
    await page.goto(path);
    for (const width of [320, 640, 768, 820, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => visibleShare(page), `${path}, ${width} px`).toBeGreaterThan(0.99);
    }
  }
});

test("a column only shows up once a name of the usual length fits beside it", async ({ page }, testInfo) => {
  const name = "Angebot Muster AG.docx";
  const path = testInfo.outputPath(name);
  copyFileSync(helloDocx, path);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, path, name);
  // Je kurz vor und nach den Breiten, an denen eine Spalte dazukommt.
  for (const width of [575, 576, 671, 672, 815, 816, 911, 912]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => visibleShare(page, name), `${width} px`).toBeGreaterThan(0.99);
  }
});

test("a column without room is still there to sort by, with the keyboard too", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  await page.setViewportSize({ width: 820, height: 900 });
  // Ausgeblendete Köpfe hört auch ein Screenreader nicht.
  await expect(page.getByRole("columnheader")).toHaveText(["", "Name", "Geändert", /^Aktionen/]);
  const status = page.getByTestId("node-table-status");
  await page.getByRole("columnheader", { name: "Geändert" }).getByRole("button").press("Enter");
  await expect(status).toHaveText("Sortiert nach Geändert, absteigend");
  const menu = page.getByRole("button", { name: /^Sortieren/ });
  await menu.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Name" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("Sortiert nach Größe, absteigend");
  await expect(menu).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("columnheader", { name: "Größe" })).toHaveAttribute("aria-sort", "descending");
  await expect(menu).toHaveCount(0);
});

test("each cell stands under the head of its column, however wide the list", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  const cells = page.locator("tr[data-id]").getByRole("cell");
  const box = "hello.docx auswählen";
  const actions = "hello.docx teilen Aktionen für hello.docx";
  for (const [width, heads, row] of [
    [768, ["", "Name", /^Aktionen/], [box, NAME, actions]],
    [820, ["", "Name", "Geändert", /^Aktionen/], [box, NAME, /^Heute, /, actions]],
    [1280, ["", "Name", "Geändert", "Größe", /^Aktionen/], [box, NAME, /^Heute, /, /^1,8.KB$/, actions]],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("columnheader")).toHaveText([...heads]);
    await expect(cells, `${width} px`).toHaveCount(row.length);
    for (const [at, name] of row.entries()) await expect(cells.nth(at)).toHaveAccessibleName(name);
  }
  // Genau vor und an jeder Breite, an der eine Spalte dazukommt: ohne und mit Seitenleiste.
  for (const [width, columns] of [
    [575, 3],
    [576, 4],
    [671, 4],
    [672, 5],
    [815, 3],
    [816, 4],
    [911, 4],
    [912, 5],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("columnheader"), `Köpfe, ${width} px`).toHaveCount(columns);
    await expect(cells, `Zellen, ${width} px`).toHaveCount(columns);
  }
});

test("with letters twice as large on a phone the name can still be read and opened", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  await expect.poll(() => visibleShare(page)).toBeGreaterThan(0.5);
  await page.getByRole("link", { name: NAME }).click();
  await expect(page).toHaveURL(/\/edit\//);
});

test("with larger letters on a small phone the buttons of a row stand one below the other", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: "html { font-size: 125% }" });
  const buttons = page.locator("tr[data-id]").getByRole("button");
  await expect(buttons).toHaveCount(2);
  const stacked = async () => {
    const [share, menu] = [await buttons.nth(0).boundingBox(), await buttons.nth(1).boundingBox()];
    return Boolean(share && menu && menu.y >= share.y + share.height);
  };
  await expect.poll(stacked).toBe(true);
});
