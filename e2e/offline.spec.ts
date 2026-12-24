import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { credentialsFor, row, rowAction, signUp, upload } from "./app";
import { runSql } from "./database";

/**
 * Ohne Netz sagt jede Aktion gleich, dass der Server nicht erreichbar ist, und nichts geht später von selbst
 * hinaus (#386, main.tsx `networkMode`). Die Dateiverwaltung prüft files-offline.spec.ts, das Passwort
 * submitted-values.spec.ts.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";

type Start = { page: Page; browser: Browser; baseURL: string | undefined; id: string; ben: string };

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

const goOffline = async (page: Page) => {
  // Braucht einen Rechner mit Netz: Ist Chromium schon vorher offline, kommt kein `offline`.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
};

/** Anna mit „hello.docx“ und ein Konto für Ben, der die Datei schon bearbeiten darf, wenn `shared`. */
const start = async (page: Page, browser: Browser, testInfo: TestInfo, shared: boolean) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  const ben = anna.email.replace("@", "-ben@");
  const context = await browser.newContext();
  await signUp(await context.newPage(), { name: "Ben Kurz", email: ben, password: "geheim-genug" });
  await context.close();
  await page.goto("/");
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = `${await row(page, "hello.docx").getAttribute("data-id")}`;
  if (shared) {
    const given = await page.request.put(`/api/nodes/${id}/shares`, { data: { email: ben, role: "edit" } });
    expect(given.ok(), await given.text()).toBe(true);
  }
  return { id, ben };
};

const openSharing = async (page: Page) => {
  await press(page, "hello.docx teilen");
  await expect(page.getByRole("region", { name: "Links" })).toBeVisible();
};

const openSettings = async (page: Page) => {
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Schlüssel anlegen" })).toBeVisible();
};

const accountMenu = async (page: Page, email: string, action: string) => {
  await page
    .locator(`li[data-account="${email}"]`)
    .getByRole("button", { name: /^Aktionen für/ })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
};

const openAccounts = async ({ page, ben }: Start) => {
  runSql([
    {
      sql: `insert into account_status (user_id, role) select id, 'admin' from user where email = ?
            on conflict (user_id) do update set role = 'admin'`,
      params: [ben.replace("-ben@", "@")],
    },
  ]);
  await openSettings(page);
  await expect(page.locator(`li[data-account="${ben}"]`)).toBeVisible();
};

type Case = {
  what: string;
  shared?: boolean;
  /** Was noch mit Netz geschieht; gibt die Seite zurück, wenn es nicht Annas ist. */
  // biome-ignore lint/suspicious/noConfusingVoidType: die meisten geben nichts zurück
  prepare: (start: Start) => Promise<Page | void>;
  act: (page: Page, start: Start) => Promise<unknown>;
  says?: string;
};

const CASES: Case[] = [
  {
    what: "sharing",
    prepare: async ({ page, ben }) => {
      await openSharing(page);
      await page.getByLabel("E-Mail des Kontos").fill(ben);
    },
    act: (page) => press(page, "Teilen"),
  },
  {
    what: "changing a right",
    shared: true,
    prepare: ({ page }) => openSharing(page),
    act: (page) => page.getByLabel("Recht von Ben Kurz").selectOption({ label: "Darf ansehen" }),
  },
  {
    what: "taking a share back",
    shared: true,
    prepare: ({ page }) => openSharing(page),
    act: (page) => press(page, "Freigabe für Ben Kurz entfernen"),
  },
  {
    what: "making an invite link",
    prepare: ({ page }) => openSharing(page),
    act: (page) => press(page, "Link erstellen"),
  },
  {
    what: "deleting an invite link",
    prepare: async ({ page }) => {
      await openSharing(page);
      await press(page, "Link erstellen");
      await expect(page.getByRole("button", { name: "Link löschen" })).toBeVisible();
    },
    act: (page) => press(page, "Link löschen"),
  },
  {
    what: "accepting an invitation",
    prepare: async ({ page, browser, baseURL, id, ben }) => {
      const link = await page.request.post(`/api/nodes/${id}/invites`, { data: { role: "view", days: 7 } });
      const { token } = (await link.json()) as { token: string };
      const context = await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" });
      const guest = await context.newPage();
      await signUp(guest, { name: "Clara Lang", email: `c-${ben}`, password: "geheim-genug" });
      await guest.goto(`/invite/${token}`);
      await expect(guest.getByRole("button", { name: "Einladung annehmen" })).toBeVisible();
      return guest;
    },
    act: (page) => press(page, "Einladung annehmen"),
  },
  {
    what: "making an access token",
    prepare: ({ page }) => openSettings(page),
    act: (page) => press(page, "Schlüssel anlegen"),
  },
  {
    what: "revoking an access token",
    prepare: async ({ page }) => {
      await openSettings(page);
      await press(page, "Schlüssel anlegen");
      await expect(page.getByRole("button", { name: "Claude Code widerrufen" })).toBeVisible();
    },
    act: (page) => press(page, "Claude Code widerrufen"),
  },
  {
    what: "locking an account",
    prepare: openAccounts,
    act: async (page, { ben }) => {
      await accountMenu(page, ben, "Sperren");
      const confirm = page.getByRole("dialog").getByRole("button", { name: "Sperren" });
      if (await confirm.count()) await confirm.click();
    },
  },
  {
    what: "making a link to reset a password",
    prepare: openAccounts,
    act: (page, { ben }) => accountMenu(page, ben, "Link zum Zurücksetzen"),
  },
  {
    what: "keeping a version",
    prepare: async ({ page }) => {
      await rowAction(page, "hello.docx", "Versionen");
      await expect(page.getByRole("button", { name: "Version 1 behalten" })).toBeVisible();
    },
    act: (page) => press(page, "Version 1 behalten"),
  },
  {
    what: "downloading",
    prepare: async () => {},
    act: (page) => rowAction(page, "hello.docx", "Herunterladen"),
    says: `Herunterladen von „hello.docx“ fehlgeschlagen: ${UNREACHABLE}`,
  },
];

for (const { what, shared = false, prepare, act, says = UNREACHABLE } of CASES)
  test(`without a network ${what} says so, and nothing is sent later`, async ({
    page: anna,
    browser,
    baseURL,
  }, testInfo) => {
    const begun: Start = { page: anna, browser, baseURL, ...(await start(anna, browser, testInfo, shared)) };
    const page = (await prepare(begun)) ?? anna;
    await goOffline(page);
    await act(page, begun);
    await expect.soft(page.getByRole("alert").filter({ hasText: says })).toBeVisible({ timeout: 3_000 });
    const sent: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/") && (request.method() !== "GET" || pathname.endsWith("/content")))
        sent.push(`${request.method()} ${pathname}`);
    });
    await page.context().setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    // Auf eine Anfrage, die nicht kommen soll, lässt sich nur eine Weile warten.
    await page.waitForTimeout(2_000);
    expect(sent).toEqual([]);
  });

test("a share the server does not take back or change says so and stays as it is", async ({
  page,
  browser,
}, testInfo) => {
  await start(page, browser, testInfo, true);
  await openSharing(page);
  const refused = { status: 500, json: { error: { kind: "internal", message: "Gestört." } } };
  await page.route("**/api/nodes/*/shares**", (route) =>
    route.request().method() === "GET" ? route.continue() : route.fulfill(refused),
  );
  const alert = page.getByRole("alert");
  const right = page.getByLabel("Recht von Ben Kurz");
  await press(page, "Freigabe für Ben Kurz entfernen");
  await expect(alert).toHaveText("Gestört.", { timeout: 3_000 });
  // Eine neue Aktion räumt die alte Meldung weg; danach steht wieder genau eine da.
  await right.selectOption({ label: "Darf ansehen" });
  await expect(alert).toHaveText("Gestört.");
  await expect(right).toHaveValue("edit");
  await page.unroute("**/api/nodes/*/shares**");
  await right.selectOption({ label: "Darf ansehen" });
  await expect(right).toHaveValue("view");
  await expect(alert).toHaveCount(0);
});

test("with the server gone but the network up, no failure waits for the lists", async ({
  page,
  browser,
}, testInfo) => {
  await start(page, browser, testInfo, false);
  await openSettings(page);
  await press(page, "Schlüssel anlegen");
  const revoke = page.getByRole("button", { name: "Claude Code widerrufen" });
  await expect(revoke).toBeVisible();
  await page.route(/\/api\/tokens(\/|$)/, (route) => route.abort("connectionrefused"));
  await revoke.click();
  await expect.soft(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  await page.goto("/");
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.getByRole("button", { name: "Version 1 behalten" })).toBeVisible();
  await page.route(/\/api\/files\/[^/]+\/versions/, (route) => route.abort("connectionrefused"));
  await press(page, "Version 1 behalten");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
});

for (const [mode, act] of [
  ["signIn", "Anmelden"],
  ["signUp", "Konto anlegen"],
] as const)
  test(`without a network the page to ${mode} says so in the language of the app`, async ({ page }) => {
    await page.goto(`/login?mode=${mode}`);
    if (mode === "signUp") await page.getByLabel("Name").fill("Anna Berger");
    await page.getByLabel("E-Mail").fill("anna@example.org");
    await page.getByLabel("Passwort").fill("geheim-genug");
    await goOffline(page);
    await page.locator("form").getByRole("button", { name: act, exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  });
