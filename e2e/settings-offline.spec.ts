/** Der Grund, den ein Abschnitt der Einstellungen ohne Netz und bei Ablehnung durch den Server nennt. */

import { expect, test } from "@playwright/test";
import { credentialsFor, goOffline, goOnline, signUp } from "./app";
import { accountRow, accountsSection, makeAdmin } from "./managed-accounts";

const UNREACHABLE = "Der Server ist nicht erreichbar.";

for (const [section, content, reason] of [
  ["Speicher", "Auf dem Server", UNREACHABLE],
  ["Passwort", "Aktuelles Passwort", UNREACHABLE],
  // Mit Bezug: Direkt unter „Schlüssel anlegen“ läse es sich sonst, als sei das gescheitert.
  ["Zugangsschlüssel", "Noch kein", `Deine Schlüssel sind nicht geladen: ${UNREACHABLE}`],
] as const)
  test(`without a network the settings say why “${section}” is empty`, async ({ page }, testInfo) => {
    // Das Netz geht weg, bevor die Seite den Speicher kennt; Passwort und Schlüssel fragt erst die Einstellungsseite.
    await page.route("**/api/storage", (route) => route.abort());
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Einstellungen" })).toBeVisible();
    await goOffline(page);
    await page.getByRole("link", { name: "Einstellungen" }).click();
    const region = page.getByRole("region", { name: section });
    await expect(region).toBeVisible();
    await expect(region.getByRole("alert")).toHaveText(reason, { timeout: 5_000 });
    await page.unroute("**/api/storage");
    await goOnline(page);
    await expect(region).toContainText(content);
    await expect(region.getByRole("alert")).toHaveCount(0);
  });

test("the password section keeps the server's own reason when it refuses", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.route("**/api/auth/list-accounts", (route) => route.fulfill({ status: 429, json: {} }));
  await page.goto("/settings");
  // Nach dem letzten Versuch der Abfrage (nach 1, 2 und 4 Sekunden).
  await expect(page.getByRole("region", { name: "Passwort" }).getByRole("alert")).toHaveText(
    "Zu viele Versuche. Bitte warte einen Moment.",
  );
});

test("without a network an admin reads why the accounts are missing, not that they load", async ({
  page,
}, testInfo) => {
  const credentials = credentialsFor(testInfo);
  await signUp(page, credentials);
  makeAdmin(credentials.email);
  // Die Rolle ist schon da, die Liste noch nicht: Ihre erste Anfrage scheitert, vor der zweiten ist das Netz weg.
  await page.route("**/api/admin/accounts", (route) => route.abort());
  const asked = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/admin/accounts"),
  );
  await page.goto("/settings");
  await asked;
  await goOffline(page);
  const section = accountsSection(page);
  await expect(section.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 5_000 });
  await expect(section).not.toContainText("werden geladen");
  await page.unroute("**/api/admin/accounts");
  await goOnline(page);
  await expect(accountRow(page, credentials.email)).toBeVisible();
  await expect(section.getByRole("alert")).toHaveCount(0);
});
