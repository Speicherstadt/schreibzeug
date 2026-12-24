import { type Browser, expect, type Page, type Route, test } from "@playwright/test";
import { createFolder, credentialsFor, signUp } from "./app";
import { runSql } from "./database";
import { startLossyProxy } from "./lossy-proxy";

/**
 * Was die App sendet, ist, was abgeschickt wurde, nicht, was danach in den Feldern steht (#386): Ohne Netz
 * hielt TanStack Query die Änderung zurück und las die Felder erst beim Senden.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";
const SENT = "erstes-neues-passwort";
const UNSURE =
  "Keine Antwort vom Server. Vielleicht gilt das neue Passwort schon: Melde dich ab und mit dem neuen wieder an. Klappt das nicht, gilt noch das alte.";
const SIGNED_OUT =
  "Du bist nicht mehr angemeldet. Vielleicht gilt das neue Passwort schon: Melde dich damit an, sonst mit dem alten.";

const fillChange = async (page: Page, current: string) => {
  await page.getByLabel("Aktuelles Passwort").fill(current);
  await page.getByLabel("Neues Passwort", { exact: true }).fill(SENT);
  await page.getByLabel("Neues Passwort wiederholen").fill(SENT);
};

const goOffline = async (page: Page) => {
  // Braucht einen Rechner mit Netz: Ist Chromium schon vorher offline, kommt kein `offline`.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
};

/** Das Netz kommt zurück; gibt zurück, was danach an `path` ging. */
const sentOnceOnline = async (page: Page, path: RegExp) => {
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && path.test(new URL(request.url()).pathname))
      sent.push(request.postDataJSON());
  });
  await page.context().setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
  // Auf eine Anfrage, die nicht kommen soll, lässt sich nur eine Weile warten.
  await page.waitForTimeout(2_000);
  return sent;
};

test("without a network a password change says so at once, and no password is set later", async ({
  page,
  request,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  await page.goto("/settings");
  const next = page.getByLabel("Neues Passwort", { exact: true });
  const repeat = page.getByLabel("Neues Passwort wiederholen");
  const change = page.getByRole("button", { name: "Passwort ändern" });
  await page.getByLabel("Aktuelles Passwort").fill(anna.password);
  await next.fill(SENT);
  await repeat.fill(SENT);
  await goOffline(page);
  await change.click();
  await expect.soft(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  await next.fill("halb getippt");
  expect(await sentOnceOnline(page, /\/change-password$/)).toEqual([]);
  // Mit Netz gelingt es, mit dem, was jetzt abgeschickt wird.
  await next.fill(SENT);
  await change.click();
  await expect(page.getByText("Passwort geändert")).toBeVisible();
  const signIn = await request.post("/api/auth/sign-in/email", {
    data: { email: anna.email, password: SENT },
  });
  expect(signIn.ok(), await signIn.text()).toBe(true);
});

for (const { what, lose } of [
  { what: "the connection breaks", lose: (route: Route) => route.abort("connectionreset") },
  // Ein Proxy, der den Server nicht mehr erreicht, antwortet mit einer eigenen Seite.
  { what: "a proxy gives up", lose: (route: Route) => route.fulfill({ status: 504, body: "<h1>504</h1>" }) },
])
  test(`when ${what}, a password change says that the new one may already hold`, async ({
    page,
    request,
  }, testInfo) => {
    const anna = credentialsFor(testInfo);
    await signUp(page, anna);
    await page.goto("/settings");
    await fillChange(page, anna.password);
    await page.route("**/api/auth/change-password", async (route) => {
      expect((await route.fetch()).ok()).toBe(true);
      await lose(route);
    });
    await page.getByRole("button", { name: "Passwort ändern" }).click();
    await expect(page.getByRole("alert")).toHaveText(UNSURE);
    // Der Server hat die Sitzung beendet, das neue Cookie ging mit der Antwort verloren.
    await page.unroute("**/api/auth/change-password");
    await page.context().clearCookies();
    await page.getByRole("button", { name: "Passwort ändern" }).click();
    await expect(page.getByRole("alert")).toHaveText(SIGNED_OUT);
    const signIn = await request.post("/api/auth/sign-in/email", {
      data: { email: anna.email, password: SENT },
    });
    expect(signIn.ok(), await signIn.text()).toBe(true);
  });

test("when the network goes while a password change is under way, the message says that it may hold", async ({
  page,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  await page.goto("/settings");
  await fillChange(page, anna.password);
  await page.route("**/api/auth/change-password", async (route) => {
    expect((await route.fetch()).ok()).toBe(true);
    await goOffline(page);
    await route.abort("internetdisconnected");
  });
  await page.getByRole("button", { name: "Passwort ändern" }).click();
  await expect(page.getByRole("alert")).toHaveText(UNSURE);
});

test("when the browser repeats a password change by itself, the message still says that it may hold", async ({
  page,
  baseURL,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  const proxy = await startLossyProxy(baseURL ?? "", "/change-password");
  await page.goto(`${proxy.url}/settings`);
  await fillChange(page, anna.password);
  await page.getByRole("button", { name: "Passwort ändern" }).click();
  await expect(page.getByRole("alert")).toHaveText(SIGNED_OUT);
  expect(proxy.answers).toEqual([200, 401]);
  proxy.stop();
});

/** Eine Person ohne Sitzung auf der Seite hinter einem Link zum Zurücksetzen, das Passwort schon eingegeben. */
const openReset = async (
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  testInfo: Parameters<typeof credentialsFor>[0],
) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  runSql([
    {
      sql: `insert into account_status (user_id, role) select id, 'admin' from user where email = ?
            on conflict (user_id) do update set role = 'admin'`,
      params: [admin.email],
    },
  ]);
  const context = await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" });
  const guest = await context.newPage();
  const email = `clara-${admin.email}`;
  await signUp(guest, { name: "Clara Lang", email, password: "geheim-genug" });
  await context.clearCookies();
  const accounts = (await (await page.request.get("/api/admin/accounts")).json()) as {
    id: string;
    email: string;
  }[];
  const id = accounts.find((account) => account.email === email)?.id;
  const link = await page.request.post(`/api/admin/accounts/${id}/reset-link`);
  expect(link.ok(), await link.text()).toBe(true);
  await guest.goto(`/reset/${((await link.json()) as { token: string }).token}`);
  const next = guest.getByLabel("Neues Passwort", { exact: true });
  await next.fill(SENT);
  await guest.getByLabel("Neues Passwort wiederholen").fill(SENT);
  return { guest, context, next, email };
};

test("without a network a password reset says so at once, and no password is set later", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const { guest, context, next } = await openReset(page, browser, baseURL, testInfo);
  await goOffline(guest);
  await guest.getByRole("button", { name: "Passwort festlegen" }).click();
  await expect.soft(guest.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  await next.fill("halb getippt");
  expect(await sentOnceOnline(guest, /\/reset-password$/)).toEqual([]);
  await context.close();
});

test("when the answer to a reset is lost, the page says so and leads to the sign-in", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const { guest, context, email } = await openReset(page, browser, baseURL, testInfo);
  await guest.route("**/api/auth/reset-password", async (route) => {
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort("connectionreset");
  });
  await guest.getByRole("button", { name: "Passwort festlegen" }).click();
  await expect(guest.getByRole("alert")).toHaveText(
    "Keine Antwort vom Server. Vielleicht gilt das neue Passwort schon: Melde dich damit an. Klappt das nicht, öffne diesen Link noch einmal.",
  );
  await guest.getByRole("link", { name: "Zur Anmeldung" }).click();
  await guest.getByLabel("E-Mail").fill(email);
  await guest.getByLabel("Passwort").fill(SENT);
  await guest.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Meine Dateien");
  await context.close();
});

test("when the browser repeats a reset by itself, the page still leads to the sign-in", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const { guest, context, next } = await openReset(page, browser, baseURL, testInfo);
  const proxy = await startLossyProxy(baseURL ?? "", "/reset-password");
  await guest.goto(`${proxy.url}${new URL(guest.url()).pathname}`);
  await next.fill(SENT);
  await guest.getByLabel("Neues Passwort wiederholen").fill(SENT);
  await guest.getByRole("button", { name: "Passwort festlegen" }).click();
  await expect(guest.getByRole("alert")).toHaveText(
    "Dieser Link gilt nicht (mehr). Hast du damit gerade ein Passwort festgelegt, melde dich damit an. Sonst frag nach einem neuen.",
  );
  await expect(guest.getByRole("link", { name: "Zur Anmeldung" })).toBeVisible();
  expect(proxy.answers).toEqual([200, 400]);
  proxy.stop();
  await context.close();
});

test("an invite link gets the right and the days it was asked for", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await createFolder(page, "Ablage");
  await page.getByRole("button", { name: "Ablage teilen" }).click();
  const links = page.getByRole("region", { name: "Links" });
  await expect(links).toBeVisible();
  // Nicht die Voreinstellung: Sonst fiele nicht auf, wenn sie statt der Wahl hinausginge.
  await links.getByRole("combobox").nth(1).selectOption("30");
  await goOffline(page);
  await links.getByRole("button", { name: "Link erstellen" }).click();
  await links.getByRole("combobox").first().selectOption("edit");
  await links.getByRole("combobox").nth(1).selectOption("1");
  const sent = await sentOnceOnline(page, /\/invites$/);
  expect(sent).toEqual([{ role: "view", days: 30 }]);
});

test("an access token gets the name and the right it was asked for", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/settings");
  const create = page.getByRole("button", { name: "Schlüssel anlegen" });
  await expect(create).toBeVisible();
  const form = page.locator("form").filter({ has: create });
  await form.getByRole("textbox").fill("Nur lesen");
  await form.getByRole("combobox").first().selectOption("read");
  await form.getByRole("combobox").nth(1).selectOption("365");
  await goOffline(page);
  await create.click();
  await form.getByRole("textbox").fill("Etwas anderes");
  await form.getByRole("combobox").first().selectOption("write");
  await form.getByRole("combobox").nth(1).selectOption("30");
  const sent = await sentOnceOnline(page, /\/tokens$/);
  expect(sent).toEqual([{ name: "Nur lesen", scope: "read", days: 365 }]);
});
