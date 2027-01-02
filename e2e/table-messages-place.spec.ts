import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { credentialsFor, row, rowAction, signUp } from "./app";

/** Meldungen über den Dateilisten nehmen keinen Platz: Keine Zeile rutscht, wenn eine kommt oder geht (#348). */

const SIZES = [
  { width: 360, height: 740 },
  { width: 1280, height: 720 },
];

/** Legt Ordner über die API an, für den Papierkorb gleich hinein, und öffnet die Liste. */
const openList = async (page: Page, testInfo: TestInfo, count: number, inTrash = false) => {
  await signUp(page, credentialsFor(testInfo));
  const names = Array.from({ length: count }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
  for (const name of names) {
    const made = await page.request.post("/api/folders", { data: { parentId: null, name } });
    const { id } = (await made.json()) as { id: string };
    if (inTrash) expect((await page.request.post(`/api/nodes/${id}/trash`)).ok()).toBe(true);
  }
  await page.goto(inTrash ? "/trash" : "/");
  await expect(row(page, names[0] ?? "")).toBeVisible();
  return names;
};

const fails = (page: Page, url: string) =>
  page.route(url, (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );

const boxOf = async (element: Locator) => {
  const box = await element.boundingBox();
  if (!box) throw new Error("Not on the page");
  return box;
};
const top = async (page: Page, name: string) => (await boxOf(row(page, name))).y;

const overlap = async (one: Locator, other: Locator) => {
  const [a, b] = [await boxOf(one), await boxOf(other)];
  return a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1 && a.x < b.x + b.width && b.x < a.x + a.width;
};

const status = (page: Page) => page.getByTestId("node-table-status");

for (const size of SIZES) {
  test(`a failure that comes and goes moves no row (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 3, true);
    await fails(page, "**/api/nodes/*/restore");
    const before = await top(page, "Ordner 01");
    await page.getByRole("button", { name: "Ordner 03 wiederherstellen" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toBeInViewport({ ratio: 1 });
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
    // Die erste Zeile hat noch den Fokus und liegt frei, obwohl die Liste nicht weiter nach unten kann.
    expect(await overlap(alert, row(page, "Ordner 03"))).toBe(false);
    await alert.getByRole("button", { name: "Schließen" }).click();
    await expect(alert).toHaveCount(0);
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
  });

  test(`a confirmation that comes and goes moves no row (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 2);
    const before = await top(page, "Ordner 01");
    await rowAction(page, "Ordner 02", "In den Papierkorb");
    await expect(status(page)).toContainText("Ordner 02");
    await expect(row(page, "Ordner 02")).toHaveCount(0);
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
    await expect(status(page)).toBeEmpty({ timeout: 10_000 });
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
  });

  test(`far down a long list a confirmation is in view (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 30);
    await rowAction(page, "Ordner 30", "In den Papierkorb");
    await expect(status(page)).toContainText("Ordner 30");
    await expect(status(page)).toBeInViewport({ ratio: 1, timeout: 3_000 });
    expect(await overlap(status(page), row(page, "Ordner 29"))).toBe(false);
  });

  test(`a failure covers no button above the list that has the focus (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 2);
    await fails(page, "**/api/nodes/*/trash");
    await rowAction(page, "Ordner 01", "In den Papierkorb");
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    for (const name of ["Neuer Ordner", "Neu", "Hochladen"]) {
      const button = page.getByRole("main").getByRole("button", { name, exact: true });
      await button.focus();
      expect(await overlap(alert, button), name).toBe(false);
    }
  });

  test(`a menu that is open lies above a failure (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 12);
    await fails(page, "**/api/nodes/*/trash");
    await rowAction(page, "Ordner 12", "In den Papierkorb");
    await expect(page.getByRole("alert")).toBeVisible();
    await row(page, "Ordner 01").getByRole("button").last().click();
    for (const item of await page.getByRole("menuitem").all()) await item.click({ trial: true });
  });
}
