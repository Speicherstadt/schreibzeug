import { expect, type Page, test } from "@playwright/test";
import { credentialsFor, goOffline, goOnline, signUp } from "./app";
import { makeAdmin } from "./managed-accounts";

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

for (const [last, url] of [
  ["storage", "**/api/storage"],
  ["account's sign-ins", "**/api/auth/list-accounts"],
  ["tokens", "**/api/tokens"],
] as const)
  test(`tokens and accounts stay where they appear when the ${last} come last`, async ({
    page,
  }, testInfo) => {
    // Hoch genug, dass alle Abschnitte schon beim Laden im Bild lägen.
    await page.setViewportSize({ width: 1280, height: 1600 });
    const credentials = credentialsFor(testInfo);
    await signUp(page, credentials);
    makeAdmin(credentials.email);
    for (const name of ["Eins", "Zwei", "Drei"]) {
      const made = await page.request.post("/api/tokens", { data: { name, scope: "read", days: 30 } });
      expect(made.ok(), await made.text()).toBe(true);
    }
    await page.route(url, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.continue();
    });
    await page.goto("/settings");
    /** Wo der Abschnitt steht, sobald er zu sehen ist. */
    const topOf = async (name: string) => {
      const heading = page.getByRole("heading", { name, exact: true });
      await expect(heading).toBeVisible();
      return (await heading.boundingBox())?.y;
    };
    const tops = () => Promise.all(["Zugangsschlüssel", "Konten"].map(topOf));
    const before = await tops();
    await expect(page.getByRole("region", { name: "Speicher" })).toContainText("Auf dem Server");
    await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible();
    await expect(page.getByRole("button", { name: "Drei widerrufen" })).toBeVisible();
    expect(await tops()).toEqual(before);
  });

test("the password can be changed while the storage does not load", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.route("**/api/storage", (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto("/settings");
  // Gleich nach dem ersten Fehlschlag, nicht erst, wenn das Warten aufhört.
  await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible({ timeout: 3_000 });
});

for (const [what, url] of [
  ["storage", "**/api/storage"],
  ["account's sign-ins", "**/api/auth/list-accounts"],
  ["tokens", "**/api/tokens"],
] as const)
  test(`the sections below can be used while the ${what} get no answer`, async ({ page }, testInfo) => {
    const credentials = credentialsFor(testInfo);
    await signUp(page, credentials);
    makeAdmin(credentials.email);
    // Nie beantwortet, etwa weil das Laufwerk der Daten hängt (apps/server src/disk.ts).
    await page.route(url, () => {});
    await page.goto("/settings");
    await expect(page.getByRole("button", { name: "Schlüssel anlegen" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Konten" })).toBeVisible();
  });

/** Beantwortet das Lesen mit einem Fehler, bis die Abfrage aufgibt und ihre Meldung im Abschnitt steht. */
const failToLoad = async (page: Page, url: string, section: string) => {
  await page.route(url, (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  );
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: section }).getByRole("alert")).toBeVisible({
    timeout: 20_000,
  });
};

test("what was typed stays while the storage is asked for again after an error", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await failToLoad(page, "**/api/storage", "Speicher");
  const password = page.getByLabel("Aktuelles Passwort");
  await password.fill("geheim");
  // Zurück im Fenster fragt die App von selbst neu (TanStack Query, focusManager).
  const again = page.waitForRequest("**/api/storage");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await again;
  await expect(password).toHaveValue("geheim");
});

test("a new token is shown although the list of tokens does not load", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await failToLoad(page, "**/api/tokens", "Zugangsschlüssel");
  const section = page.getByRole("region", { name: "Zugangsschlüssel" });
  const again = page.waitForResponse(
    (response) => response.url().endsWith("/api/tokens") && response.request().method() === "GET",
  );
  await section.getByRole("button", { name: "Schlüssel anlegen" }).click();
  await again;
  // Er wird nur dieses eine Mal gezeigt.
  await expect(section.getByRole("textbox", { name: "Zugangsschlüssel", exact: true })).toBeVisible();
});

test("typing in a field goes on when the network comes back", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await expect(page.getByTestId("storage-meter")).toBeVisible();
  await page.route(/\/api\/(auth\/list-accounts|tokens)$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await goOffline(page);
  await page.getByRole("link", { name: "Einstellungen" }).click();
  const name = page.getByRole("textbox", { name: "Name des Schlüssels" });
  // Ohne Netz gleich, nicht erst, wenn das Warten aufhört.
  await expect(name).toBeVisible({ timeout: 3_000 });
  await name.fill("Mein ");
  const again = page.waitForRequest("**/api/tokens");
  await goOnline(page);
  await again;
  await page.keyboard.type("Notebook", { delay: 30 });
  await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Mein Notebook");
});

test("the storage in the navigation leads to its section, also in a low window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await page.getByTestId("storage-meter").click();
  await expect(page.getByLabel("Aktuelles Passwort")).toBeVisible();
  await expect.poll(() => page.locator("main").evaluate((main) => main.scrollTop)).toBeGreaterThan(0);
});
