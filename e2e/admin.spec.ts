import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { credentialsFor, signIn, signUp } from "./app";
import { runSql } from "./database";

/**
 * Konten verwalten (#153, docs/accounts.md „Managing accounts“): Ein Admin sperrt und entsperrt,
 * gibt die Rolle weiter und erzeugt einen Link zum Zurücksetzen, den die Person einmal benutzt.
 */

/** Macht das Konto zum Admin; im E2E-Lauf ist das erste Konto irgendein Test. */
const makeAdmin = (email: string) =>
  runSql([
    {
      sql: `insert into account_status (user_id, role) select id, 'admin' from user where email = ?
            on conflict (user_id) do update set role = 'admin'`,
      params: [email],
    },
  ]);

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const violations = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`);
};

/** Eine zweite Person in einem eigenen Browser, angemeldet. */
const otherPerson = async (browser: Browser, email: string, name: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signUp(page, { name, email, password: "geheim-genug" });
  return { context, page };
};

const accountRow = (page: Page, email: string) =>
  page.getByRole("region", { name: "Konten" }).locator(`li[data-account="${email}"]`);

const choose = async (page: Page, email: string, action: string) => {
  await accountRow(page, email)
    .getByRole("button", { name: /^Aktionen für/ })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
};

test("an admin locks and unlocks an account and passes on the role", async ({ page, browser }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz");

  await page.goto("/settings");
  const row = accountRow(page, benEmail);
  await expect(row).toContainText("Ben Kurz");
  await expect(row).toContainText("Zuletzt angemeldet");
  expect(await violations(page), "settings of an admin").toEqual([]);

  await choose(page, benEmail, "Sperren");
  await expect(row).toContainText("Gesperrt");
  await expect(page.getByRole("status").filter({ hasText: "Ben Kurz ist gesperrt" })).toBeVisible();
  // Ben ist überall abgemeldet und kommt nicht wieder herein.
  await ben.page.goto("/recent");
  await expect(ben.page).toHaveURL(/\/login/);
  await ben.page.getByLabel("E-Mail").fill(benEmail);
  await ben.page.getByLabel("Passwort").fill("geheim-genug");
  await ben.page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(ben.page.getByRole("alert")).toHaveText(
    "Dieses Konto ist gesperrt. Wende dich an die Verwaltung des Servers.",
  );

  await choose(page, benEmail, "Entsperren");
  await expect(row).not.toContainText("Gesperrt");
  await ben.page.getByRole("button", { name: "Anmelden", exact: true }).click();
  // Zurück, wohin Ben wollte.
  await expect(ben.page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");

  // Die eigene Zeile bietet kein Sperren an.
  await accountRow(page, admin.email)
    .getByRole("button", { name: /^Aktionen für/ })
    .click();
  await expect(page.getByRole("menuitem", { name: "Sperren" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await choose(page, benEmail, "Zum Admin machen");
  await expect(row).toContainText("Admin");
  await ben.page.goto("/settings");
  await expect(ben.page.getByRole("region", { name: "Konten" })).toBeVisible();
  await ben.context.close();
});

test("a link to reset the password works once", async ({ page, browser }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const claraEmail = `clara-${admin.email}`;
  const clara = await otherPerson(browser, claraEmail, "Clara Lang");
  await clara.context.close();

  await page.goto("/settings");
  await choose(page, claraEmail, "Link zum Zurücksetzen");
  const link = page.getByRole("textbox", { name: "Link zum Zurücksetzen" });
  await expect(link).toHaveValue(/\/reset\/[\w-]{43}$/);
  await expect(page.getByRole("region", { name: "Konten" })).toContainText("gilt einmal");
  const url = await link.inputValue();

  const fresh = await browser.newContext();
  const visitor = await fresh.newPage();
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Neues Passwort");
  expect(await violations(visitor), "reset page").toEqual([]);
  await visitor.getByLabel("Neues Passwort", { exact: true }).fill("ein-ganz-neues-passwort");
  await visitor.getByLabel("Neues Passwort wiederholen").fill("ein-ganz-neues-passwort");
  await visitor.getByRole("button", { name: "Passwort festlegen" }).click();
  await expect(visitor.getByRole("status")).toHaveText(
    "Passwort festgelegt. Melde dich jetzt mit dem neuen an.",
  );
  await signIn(visitor, { name: "Clara Lang", email: claraEmail, password: "ein-ganz-neues-passwort" });

  // Ein zweites Mal gilt er nicht.
  const again = await (await browser.newContext()).newPage();
  await again.goto(url);
  await again.getByLabel("Neues Passwort", { exact: true }).fill("noch-ein-passwort!");
  await again.getByLabel("Neues Passwort wiederholen").fill("noch-ein-passwort!");
  await again.getByRole("button", { name: "Passwort festlegen" }).click();
  await expect(again.getByRole("alert")).toHaveText(
    "Dieser Link gilt nicht (mehr). Bitte frag nach einem neuen.",
  );
  await fresh.close();
});

test("a locked account that signs in through Kontext is told so", async ({ page }) => {
  // Better Auth leitet nach einer Anmeldung über Kontext mit dem Code des Fehlers hierher zurück
  // (api/routes/callback.mjs redirectOnError); die Sperre wirft ACCOUNT_LOCKED (apps/server auth.ts).
  await page.goto("/login?error=ACCOUNT_LOCKED");
  await expect(page.getByRole("alert")).toHaveText(
    "Dieses Konto ist gesperrt. Wende dich an die Verwaltung des Servers.",
  );
});

test("someone who is not admin sees no accounts", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: "Passwort" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Konten" })).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });

  test("the list and its menu fit and take a finger", async ({ page }, testInfo) => {
    const admin = credentialsFor(testInfo);
    await signUp(page, admin);
    makeAdmin(admin.email);
    await page.goto("/settings");
    const menu = accountRow(page, admin.email).getByRole("button", { name: /^Aktionen für/ });
    const box = await menu.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
  });
});
