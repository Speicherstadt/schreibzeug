import { expect, type Page, test } from "@playwright/test";
import { credentialsFor, signUp } from "./app";

/** Die Abfragen der Seite, jede später als die vorige: So träfe jede einzeln ein, was schon dasteht. */
const SLOW = [
  ["**/api/storage", 300],
  ["**/api/auth/list-accounts", 600],
  ["**/api/tokens", 900],
] as const;

/** Sammelt, wie weit sich der Inhalt beim Laden verschiebt (Layout Instability API, nur Chromium). */
const recordShifts = (page: Page) =>
  page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) shifts.push((entry as unknown as { value: number }).value);
    }).observe({ type: "layout-shift", buffered: true });
  });

for (const viewport of [
  { width: 360, height: 740 },
  { width: 1280, height: 900 },
])
  test(`the settings do not jump while they load (${viewport.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await signUp(page, credentialsFor(testInfo));
    await recordShifts(page);
    for (const [url, delay] of SLOW)
      await page.route(url, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        await route.continue();
      });
    await page.goto("/settings");
    await expect(page.getByRole("region", { name: "Speicher" })).toContainText("Auf dem Server");
    await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible();
    await expect(page.getByRole("region", { name: "Zugangsschlüssel" })).toContainText("Noch kein");
    // Zwei Bilder später sind auch die letzten Verschiebungen gemeldet.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const shifts = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
    // Unter 0,1 gilt eine Seite als ruhig (web.dev/cls); hier bleibt nur, was die Schrift ausmacht.
    expect(shifts.reduce((sum, value) => sum + value, 0)).toBeLessThan(0.02);
  });

test("the password can be changed while the storage does not load", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.route("**/api/storage", (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto("/settings");
  // Vor dem letzten Versuch der Abfrage (nach 1, 2 und 4 Sekunden).
  await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible({ timeout: 5_000 });
});
