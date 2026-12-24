import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { createFolder, openOwnFolder, row, rowAction, upload } from "./app";

/**
 * Der Dialog „Verschieben“ (#387, files/move-dialog.tsx): Er nennt immer den Ordner, in den es ginge, sagt, wenn
 * der sich nicht laden lässt, und behält den Fokus. files-offline.spec.ts prüft das Verschieben selbst ohne Netz.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";
const LISTINGS = /\/api\/nodes\?parent=/;

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const target = (page: Page) => page.getByTestId("move-target");
const here = (page: Page) => page.getByRole("button", { name: "Hierher verschieben" });
const focusInDialog = (page: Page) =>
  page.evaluate(() => Boolean(document.activeElement?.closest("dialog")) && document.activeElement?.tagName);

/** „hello.docx“ neben „Ablage“, darin „Belege“; der Dialog zum Verschieben der Datei ist offen. */
const openDialog = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await createFolder(page, "Ablage");
  const parentId = await row(page, "Ablage").getAttribute("data-id");
  const made = await page.request.post("/api/folders", { data: { name: "Belege", parentId } });
  expect(made.ok(), await made.text()).toBe(true);
  await rowAction(page, "hello.docx", "Verschieben");
  await expect(page.getByRole("button", { name: "Ordner Ablage öffnen" })).toBeVisible();
};

test("without a network a folder that cannot be loaded says so, and loads once it is back", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await press(page, "Ordner Ablage öffnen");
  await expect.soft(page.getByRole("dialog").getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  await expect.soft(target(page)).toHaveText("Ablage");
  await expect(here(page)).toBeDisabled();
  expect.soft(await focusInDialog(page)).toBeTruthy();
  await page.context().setOffline(false);
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
  await expect(here(page)).toBeEnabled();
});

test("a folder the server fails to load says why, offers another try and a way back", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Ordner Ablage öffnen");
  const alert = page.getByRole("dialog").getByRole("alert");
  // Nach drei Wiederholungen (1 + 2 + 4 s).
  await expect(alert).toHaveText(UNREACHABLE, { timeout: 12_000 });
  await expect(target(page)).toHaveText("Ablage");
  await page.unroute(LISTINGS);
  await press(page, "Noch einmal");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(await focusInDialog(page)).toBeTruthy();
});

test("while a folder loads the target is its name, and one level up leads to where it lies", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  // Ohne Antwort: Bisher stand dort der oberste Ordner, und „Eine Ebene höher“ führte auch dorthin.
  await page.route(LISTINGS, () => {});
  await press(page, "Ordner Belege öffnen");
  await expect.soft(target(page)).toHaveText("Belege");
  await expect(here(page)).toBeDisabled();
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Ablage");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
});

test("the focus stays in the dialog from folder to folder, down and up", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await page.getByRole("button", { name: "Ordner Ablage öffnen" }).focus();
  await page.keyboard.press("Enter");
  await expect(target(page)).toHaveText("Ablage");
  await expect.poll(() => focusInDialog(page)).toBeTruthy();
  const inside = page.getByRole("button", { name: "Ordner Belege öffnen" });
  await expect(inside).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(inside).toBeFocused();
  // Bis ganz nach oben; dort ist der Knopf fort.
  const up = page.getByRole("button", { name: "Eine Ebene höher" });
  while (await up.count()) {
    const shown = await target(page).textContent();
    await up.focus();
    await page.keyboard.press("Enter");
    await expect(target(page)).not.toHaveText(shown ?? "");
  }
  await expect(target(page)).toHaveText("Meine Dateien");
  await expect.poll(() => focusInDialog(page)).toBeTruthy();
});

test("a move that fails says so, until another folder is chosen", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
  );
  await here(page).click();
  const alert = page.getByRole("dialog").getByRole("alert");
  await expect(alert).toBeVisible();
  await expect.soft(alert).toHaveText(`Nicht verschoben: ${UNREACHABLE}`);
  await press(page, "Ordner Belege öffnen");
  await expect(target(page)).toHaveText("Belege");
  await expect(alert).toHaveCount(0);
});

test("a move that worked is confirmed at once, even if the lists cannot be loaded again", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await here(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 2_000 });
  await expect(page.getByTestId("node-table-status")).toHaveText("„hello.docx“ nach „Ablage“ verschoben");
});

test("on a phone the buttons are a finger's size", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const button of await page.getByRole("dialog").getByRole("button").all()) {
    const box = await button.boundingBox();
    const name = await button.evaluate((element) => element.ariaLabel ?? element.textContent);
    expect.soft(box?.height, `${name}`).toBeGreaterThanOrEqual(44);
    expect.soft(box?.width, `${name}`).toBeGreaterThanOrEqual(44);
  }
});
