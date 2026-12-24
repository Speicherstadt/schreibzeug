import { expect, type Page, test } from "@playwright/test";
import { type Credentials, createFolder, credentialsFor, row, signUp } from "./app";
import { runSql } from "./database";

/**
 * Die Sitzung endet, während die App offen ist (#355, docs/accounts.md „Web app“): Die Anmeldung führt
 * danach auf die Seite zurück, die man öffnen wollte, und nie auf eine fremde.
 */

/** Beendet alle Sitzungen des Kontos auf dem Server; die Seite weiß noch nichts davon. */
const endSessions = (email: string) =>
  runSql([
    { sql: "delete from session where user_id = (select id from user where email = ?)", params: [email] },
  ]);

const signInAgain = async (page: Page, { email, password }: Credentials) => {
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
};

/** Wohin die Anmeldung führt, laut Adresse; `null` ohne Ziel oder auf einer anderen Seite. */
const targetOf = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname === "/login" ? url.searchParams.get("redirect") : null;
};

/** Zählt, wie oft der Server die Anfragen der App mangels Sitzung ablehnt. */
const refusals = (page: Page) => {
  const paths: string[] = [];
  page.on("response", (reply) => {
    if (reply.status() === 401) paths.push(new URL(reply.url()).pathname);
  });
  return paths;
};

test("opening the settings after the session ended leads back to them", async ({ page }, testInfo) => {
  const person = credentialsFor(testInfo);
  await signUp(page, person);
  await page.goto("/recent");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");
  const refused = refusals(page);
  endSessions(person.email);

  await page.getByRole("link", { name: "Einstellungen" }).click();
  // Sofort, nicht erst, wenn die letzte Wiederholung nach sieben Sekunden scheitert.
  await expect.poll(() => targetOf(page), { timeout: 3_000 }).toBe("/settings");
  // Die erste Wiederholung käme nach einer Sekunde (query-core retryer.ts defaultRetryDelay); mit der
  // Seite, die gefragt hat, entfällt sie. Mehrere Anfragen zugleich, aber keine ein zweites Mal.
  await page.waitForTimeout(2_000);
  expect(refused.length).toBeGreaterThan(1);
  expect(new Set(refused).size).toBe(refused.length);
  expect(targetOf(page)).toBe("/settings");

  await signInAgain(page, person);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
});

test("a folder, the recent files and the editor lead back too", async ({ page }, testInfo) => {
  const person = credentialsFor(testInfo);
  await signUp(page, person);
  await page.goto("/");
  await createFolder(page, "Projekt");
  const created = await page.request.post("/api/files", {
    multipart: { file: { name: "Notiz.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo") } },
  });
  const { id } = (await created.json()) as { id: string };
  /** Öffnet mit `open` eine Seite, deren Sitzung eben endete, und meldet sich wieder an. */
  const returnsTo = async (path: RegExp, open: () => Promise<unknown>) => {
    // Neu geladen: Eine Liste, die noch im Zwischenspeicher liegt, fragte den Server nicht.
    await page.goto("/");
    await expect(row(page, "Projekt")).toBeVisible();
    endSessions(person.email);
    await open();
    await expect.poll(() => targetOf(page)).toMatch(path);
    await signInAgain(page, person);
    await expect(page).toHaveURL((url) => path.test(url.pathname));
  };

  await returnsTo(/^\/folders\/[0-9a-f-]+$/, () => row(page, "Projekt").getByRole("link").click());
  await returnsTo(/^\/recent$/, () => page.getByRole("link", { name: "Zuletzt" }).click());
  await returnsTo(new RegExp(`^/edit/${id}$`), () =>
    row(page, "Notiz.txt").getByRole("link", { name: "Notiz.txt" }).click(),
  );
});

test("a late answer to the ended session does not sign out again", async ({ page }, testInfo) => {
  const person = credentialsFor(testInfo);
  await signUp(page, person);
  await page.goto("/recent");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");
  endSessions(person.email);
  // Eine der Anfragen hängt, bis die Person wieder angemeldet ist, die anderen öffnen die Anmeldung.
  const signedIn = Promise.withResolvers<void>();
  const late = Promise.withResolvers<number>();
  await page.route(
    "**/api/tokens",
    async (route) => {
      const refusal = await route.fetch();
      await signedIn.promise;
      await route.fulfill({ response: refusal }).catch(() => {});
      late.resolve(refusal.status());
    },
    { times: 1 },
  );
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await expect.poll(() => targetOf(page)).toBe("/settings");
  await signInAgain(page, person);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
  signedIn.resolve();
  expect(await late.promise).toBe(401);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/settings$/);
});

test("the sign-in never leads to a foreign page", async ({ page, baseURL }, testInfo) => {
  const person = credentialsFor(testInfo);
  await signUp(page, person);
  const foreign: string[] = [];
  await page.route(/example\.org\/ziel/, async (route) => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    foreign.push(route.request().url());
    await route.fulfill({ body: "fremd" });
  });
  const targets = ["https://", "//", "/\\", "/\t/"].map((start) => `${start}example.org/ziel`);
  for (const target of [...targets, "javascript:alert(1)"]) {
    endSessions(person.email);
    await page.goto(`/login?redirect=${encodeURIComponent(target)}`);
    await signInAgain(page, person);
    await expect(page, target).not.toHaveURL(/\/login/);
    expect(new URL(page.url()).origin, target).toBe(baseURL);
  }
  expect(foreign).toEqual([]);
});
