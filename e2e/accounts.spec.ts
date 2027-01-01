import { expect, type Page } from "@playwright/test";
import { credentialsFor, signIn, signUp } from "./app";
import { test } from "./test";

/** Anmeldeformular, ab- und wieder anmelden, fremde Ordner, Passwort ändern. */

test("signs up through the form, signs out and back in", async ({ page }, testInfo) => {
  const { email, password } = credentialsFor(testInfo);

  await page.goto("/recent");
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await page.getByLabel("Name").fill("Clara Fuchs");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  // Back where the person wanted to go, with their name in the navigation.
  await expect(page).toHaveURL(/\/recent$/);
  await expect(page.getByTestId("user-name")).toHaveText("Clara Fuchs");

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill("falsches-passwort");
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("E-Mail oder Passwort stimmen nicht.");

  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Meine Dateien");
});

test("someone else's file is not found", async ({ page, browser }, testInfo) => {
  const anna = credentialsFor(testInfo);
  await page.request.post("/api/auth/sign-up/email", { data: anna });
  const folder = await page.request.post("/api/folders", { data: { name: "Privat", parentId: null } });
  const { id } = (await folder.json()) as { id: string };

  const other = await browser.newContext();
  const ben = await other.newPage();
  const signUp = await ben.request.post("/api/auth/sign-up/email", {
    data: { ...anna, name: "Ben", email: `ben-${anna.email}` },
  });
  expect(signUp.ok()).toBe(true);
  await ben.goto(`/folders/${id}`);
  await expect(ben.getByText("existiert nicht")).toBeVisible();
  await other.close();
});

test("changes the password in the settings and signs out the other devices", async ({
  page,
  browser,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  const elsewhere = await browser.newContext();
  const otherDevice = await elsewhere.newPage();
  await signIn(otherDevice, anna);

  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Passwort" });
  const current = section.getByLabel("Aktuelles Passwort");
  const next = section.getByLabel("Neues Passwort", { exact: true });
  const repeat = section.getByLabel("Neues Passwort wiederholen");
  const change = section.getByRole("button", { name: "Passwort ändern" });

  await current.fill("falsch-geraten!");
  await next.fill("ein-ganz-neues-passwort");
  await repeat.fill("ein-ganz-neues-passwort");
  await change.click();
  await expect(section.getByRole("alert")).toHaveText("Das aktuelle Passwort stimmt nicht.");
  // Die Meldung hängt an ihrem Feld: angesagt mit dem Feld und sichtbar an seinem Rahmen.
  await expect(current).toBeFocused();
  await expect(current).toHaveAttribute("aria-invalid", "true");
  await expect(current).toHaveAccessibleDescription("Das aktuelle Passwort stimmt nicht.");
  const border = (field: typeof current) => field.evaluate((input) => getComputedStyle(input).borderColor);
  expect(await border(current)).not.toBe(await border(next));

  await current.fill(anna.password);
  await expect(section.getByRole("alert")).toHaveCount(0);
  await expect(current).not.toHaveAttribute("aria-invalid", "true");
  await repeat.fill("ein-anderes-passwort");
  await change.click();
  await expect(section.getByRole("alert")).toHaveText("Die beiden neuen Passwörter sind verschieden.");
  await expect(repeat).toBeFocused();
  await expect(repeat).toHaveAttribute("aria-invalid", "true");
  await expect(repeat).toHaveAccessibleDescription("Die beiden neuen Passwörter sind verschieden.");
  expect(await border(repeat)).not.toBe(await border(next));

  // Beim Korrigieren verschwindet die Meldung, nicht erst beim nächsten Absenden.
  await repeat.fill("ein-ganz-neues-passwort");
  await expect(section.getByRole("alert")).toHaveCount(0);
  await expect(repeat).not.toHaveAttribute("aria-invalid", "true");
  await change.click();
  await expect(section.getByRole("status")).toHaveText(
    "Passwort geändert. Deine anderen Geräte sind abgemeldet.",
  );
  await expect(current).toHaveValue("");

  // This device stays signed in, the other one is out and gets in only with the new password.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
  await otherDevice.goto("/recent");
  await expect(otherDevice).toHaveURL(/\/login/);
  const old = await otherDevice.request.post("/api/auth/sign-in/email", {
    data: { email: anna.email, password: anna.password },
  });
  expect(old.status()).toBe(401);
  await signIn(otherDevice, { ...anna, password: "ein-ganz-neues-passwort" });
  await elsewhere.close();
});

test("keeps the focus on the button when the password is changed with the keyboard", async ({
  page,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Passwort" });
  await section.getByLabel("Aktuelles Passwort").fill(anna.password);
  await section.getByLabel("Neues Passwort", { exact: true }).fill("ein-ganz-neues-passwort");
  await section.getByLabel("Neues Passwort wiederholen").fill("ein-ganz-neues-passwort");
  const change = section.getByRole("button", { name: "Passwort ändern" });
  await change.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("status")).toHaveText(
    "Passwort geändert. Deine anderen Geräte sind abgemeldet.",
  );
  // Ein abgeschalteter Knopf verliert den Fokus an die Seite; die Tastatur finge dann oben wieder an.
  await expect(change).toBeFocused();
});

test("sends a password change once, however often it is submitted while it runs", async ({
  page,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Passwort" });
  await section.getByLabel("Aktuelles Passwort").fill(anna.password);
  await section.getByLabel("Neues Passwort", { exact: true }).fill("ein-ganz-neues-passwort");
  const repeat = section.getByLabel("Neues Passwort wiederholen");
  await repeat.fill("ein-ganz-neues-passwort");
  let sent = 0;
  await page.route("**/api/auth/change-password", async (route) => {
    sent += 1;
    // Langsam wie ein ausgelasteter Server, damit das zweite Absenden in die laufende Änderung fällt.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await repeat.press("Enter");
  await repeat.press("Enter");
  await expect(section.getByRole("status")).toHaveText(
    "Passwort geändert. Deine anderen Geräte sind abgemeldet.",
  );
  expect(sent).toBe(1);
});

test("leaves the focus on the button and no field marked when the server says to wait", async ({
  page,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Passwort" });
  const current = section.getByLabel("Aktuelles Passwort");
  await current.fill(anna.password);
  await section.getByLabel("Neues Passwort", { exact: true }).fill("ein-ganz-neues-passwort");
  await section.getByLabel("Neues Passwort wiederholen").fill("ein-ganz-neues-passwort");
  // Better Auths Rate-Limit antwortet 429 ohne Code (api/rate-limiter).
  await page.route("**/api/auth/change-password", (route) =>
    route.fulfill({
      status: 429,
      contentType: "application/json",
      body: JSON.stringify({ message: "Too many requests. Please try again later." }),
    }),
  );
  const change = section.getByRole("button", { name: "Passwort ändern" });
  await change.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("alert")).toHaveText("Zu viele Versuche. Bitte warte einen Moment.");
  // Am aktuellen Passwort liegt es nicht: kein Sprung dorthin, keine Markierung.
  await expect(change).toBeFocused();
  await expect(current).not.toHaveAttribute("aria-invalid", "true");
});

test.describe("on a phone", () => {
  // The width of the issue's acceptance criterion (#147).
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  const signedOut = async (page: Page) => {
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  };

  test("signs out by tapping, with the account in the navigation", async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.getByRole("button", { name: "Konto" }).tap();
    await expect(page.getByText("Anna Berger").filter({ visible: true })).toBeVisible();
    await page.getByRole("menuitem", { name: "Abmelden" }).tap();
    await signedOut(page);
  });

  test("signs out with the keyboard", async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.getByRole("button", { name: "Konto" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Abmelden" })).toBeFocused();
    await page.keyboard.press("Enter");
    await signedOut(page);
  });

  test("keeps the row of areas within the screen, also for a long name", async ({ page }, testInfo) => {
    const anna = { ...credentialsFor(testInfo), name: "Annabelle Wilhelmina von Hohenzollern-Sigmaringen" };
    await signUp(page, anna);
    await page.goto("/");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
    await page.getByRole("button", { name: "Konto" }).tap();
    await expect(page.getByRole("menuitem", { name: "Abmelden" })).toBeInViewport({ ratio: 1 });
  });
});

test("keeps the side menu's sign-out on a desktop and leaves the phone's account button hidden", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Abmelden" })).toBeVisible();
  await expect(page.locator('button[aria-label$="Konto"]')).toBeHidden();
});
