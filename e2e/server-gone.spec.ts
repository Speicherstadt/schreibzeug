import { expect, type Page, type TestInfo } from "@playwright/test";
import { createFile, credentialsFor, goOffline, goOnline, openOwnFolder, signUp } from "./app";
import { violations } from "./axe";
import { test } from "./test";

/**
 * Ohne Server oder Netz bleibt niemand hängen (#773): „Zurück“ führt aus dem Editor zur Liste, und lässt sich eine
 * Seite nicht öffnen, steht da, warum, mit einem Knopf für den nächsten Versuch.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";
const SESSION = "**/api/auth/get-session*";

const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const again = (page: Page) => page.getByRole("button", { name: "Noch einmal" });

/** Länger im Editor, als TanStack Query eine Antwort ohne Nutzer behält (`gcTime`, fünf Minuten). */
const sixMinutesInTheEditor = async (page: Page, testInfo: TestInfo) => {
  await page.clock.install();
  await openOwnFolder(page, testInfo);
  await createFile(page, "Textdatei", "Notiz");
  await expect(page.getByTestId("text-editor")).toBeVisible();
  await page.clock.fastForward("06:00");
};

const back = (page: Page) => page.evaluate(() => history.back());

test("back from the editor leads to the folder without a network, however long it was open", async ({
  page,
}, testInfo) => {
  await sixMinutesInTheEditor(page, testInfo);
  await goOffline(page);
  await back(page);
  // Der Ordner selbst ist nach der Zeit auch nicht mehr da; er sagt, warum (#597).
  await expect(page).toHaveURL(/\/folders\//);
  await expect(page.getByRole("main")).toContainText(UNREACHABLE);
  await expect(page.getByTestId("text-editor")).toHaveCount(0);
});

test("back from the editor leads to the folder when the server does not answer", async ({
  page,
}, testInfo) => {
  await sixMinutesInTheEditor(page, testInfo);
  await page.route("**/api/**", (route) => route.abort());
  await back(page);
  // Der Ordner selbst ist nach der Zeit auch nicht mehr da; er sagt, warum (#597).
  await expect(page).toHaveURL(/\/folders\//);
  await expect(page.getByRole("main")).toContainText(UNREACHABLE);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
});

test("a page that does not open says why and opens at the next try", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.route(SESSION, (route) => route.fulfill({ status: 503, body: "Gestört." }));
  await page.goto("/recent");
  await expect(heading(page)).toHaveText("Die Seite lässt sich nicht öffnen");
  await expect(page.getByRole("alert")).toHaveText("Der Server antwortet nicht wie erwartet (HTTP 503).");
  await expect(page).toHaveTitle("Die Seite lässt sich nicht öffnen – Schreibzeug");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page)).toEqual([]);
  }

  // Scheitert auch der nächste Versuch, steht es wieder da, und der Fokus bleibt auf dem Knopf.
  await again(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(again(page)).toBeFocused();

  await page.unroute(SESSION);
  await again(page).click();
  await expect(heading(page)).toHaveText("Zuletzt");
});

test("the sign-in page says so, too, and goes on by itself once the network is back", async ({ page }) => {
  await page.route(SESSION, (route) => route.abort());
  await page.goto("/login");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
  await page.unroute(SESSION);
  await goOffline(page);
  await goOnline(page);
  await expect(page.getByLabel("Passwort")).toBeVisible();
});

test("signing in leads on once the server answers again", async ({ page }, testInfo) => {
  const person = credentialsFor(testInfo);
  await signUp(page, person);
  await page.context().clearCookies();
  await page.goto("/recent");
  await page.getByLabel("E-Mail").fill(person.email);
  await page.getByLabel("Passwort").fill(person.password);
  await page.route(SESSION, (route) => route.abort());
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
  await page.unroute(SESSION);
  await again(page).click();
  await expect(heading(page)).toHaveText("Zuletzt");
});

test("who signs in in another tab is shown here, too, at the latest two pages later", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await page.clock.install();
  await openOwnFolder(page, testInfo);
  const ben = { ...anna, name: "Ben Kurz", email: `ben-${anna.email}` };
  const other = await browser.newContext(baseURL ? { baseURL } : {});
  await signUp(await other.newPage(), ben);
  // Alle Tabs eines Browsers teilen sich das Cookie.
  const signedIn = await page.request.post("/api/auth/sign-in/email", {
    data: ben,
    headers: { origin: new URL(page.url()).origin },
  });
  expect(signedIn.ok(), await signedIn.text()).toBe(true);
  await page.clock.fastForward("02:00");
  await page.getByRole("link", { name: "Zuletzt" }).click();
  await expect(heading(page)).toHaveText("Zuletzt");
  await expect(async () => {
    await page.getByRole("link", { name: "Papierkorb" }).click();
    await page.getByRole("link", { name: "Zuletzt" }).click();
    await expect(page.getByTestId("user-name")).toHaveText("Ben Kurz", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
});
