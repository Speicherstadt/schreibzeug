import { readFile } from "node:fs/promises";
import { type Browser, expect, type Page, type Route, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  openDocument,
  openOwnFolder,
  row,
  rowAction,
  signUp,
  upload,
} from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { runSql } from "./database";
import { test } from "./test";

/**
 * Ohne Netz sagt jede Aktion gleich, dass der Server nicht erreichbar ist, und nichts geht später von selbst
 * hinaus (#386, main.tsx `networkMode`). Die Dateiverwaltung prüft files-offline.spec.ts, das Passwort
 * submitted-values.spec.ts.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";

// Nach einer gescheiterten Änderung holt die App die Liste neu, manchmal erst, wenn der Test schon endet. Sonst
// scheitert der ganze Lauf an dieser Anfrage, obwohl jeder Test besteht.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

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
    says: `Recht von Ben Kurz nicht geändert: ${UNREACHABLE}`,
  },
  {
    what: "taking a share back",
    shared: true,
    prepare: ({ page }) => openSharing(page),
    act: (page) => press(page, "Freigabe für Ben Kurz entfernen"),
    says: `Freigabe für Ben Kurz nicht entfernt: ${UNREACHABLE}`,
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
    says: `Link nicht gelöscht: ${UNREACHABLE}`,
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
    says: `„Claude Code“ nicht widerrufen: ${UNREACHABLE}`,
  },
  {
    what: "locking an account",
    prepare: openAccounts,
    act: async (page, { ben }) => {
      await accountMenu(page, ben, "Sperren");
      const confirm = page.getByRole("dialog").getByRole("button", { name: "Sperren" });
      if (await confirm.count()) await confirm.click();
    },
    says: `Aktion für Ben Kurz fehlgeschlagen: ${UNREACHABLE}`,
  },
  {
    what: "making someone an admin",
    prepare: openAccounts,
    act: (page, { ben }) => accountMenu(page, ben, "Zum Admin machen"),
    says: `Aktion für Ben Kurz fehlgeschlagen: ${UNREACHABLE}`,
  },
  {
    what: "making a link to reset a password",
    prepare: openAccounts,
    act: (page, { ben }) => accountMenu(page, ben, "Link zum Zurücksetzen"),
    says: `Aktion für Ben Kurz fehlgeschlagen: ${UNREACHABLE}`,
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
  await expect(alert).toHaveText("Freigabe für Ben Kurz nicht entfernt: Gestört.", { timeout: 3_000 });
  // Eine neue Aktion räumt die alte Meldung weg; danach steht wieder genau eine da.
  await right.selectOption({ label: "Darf ansehen" });
  await expect(alert).toHaveText("Recht von Ben Kurz nicht geändert: Gestört.");
  await expect(right).toHaveValue("edit");
  await page.unroute("**/api/nodes/*/shares**");
  await right.selectOption({ label: "Darf ansehen" });
  await expect(right).toHaveValue("view");
  await expect(alert).toHaveCount(0);
});

/** Teilt „hello.docx“ mit so vielen weiteren Personen; „Person 1“ und so fort. */
const shareWithMore = async (page: Page, browser: Browser, testInfo: TestInfo, id: string, count: number) => {
  const context = await browser.newContext();
  const guest = await context.newPage();
  for (let at = 1; at <= count; at += 1) {
    const email = credentialsFor(testInfo).email.replace("@", `-${at}@`);
    await signUp(guest, { name: `Person ${at}`, email, password: "geheim-genug" });
    await context.clearCookies();
    const given = await page.request.put(`/api/nodes/${id}/shares`, { data: { email, role: "edit" } });
    expect(given.ok(), await given.text()).toBe(true);
  }
  await context.close();
};

test("a failure for one person stays when the next action, for another, succeeds", async ({
  page,
  browser,
}, testInfo) => {
  const { id, ben } = await start(page, browser, testInfo, true);
  await shareWithMore(page, browser, testInfo, id, 1);
  await openSharing(page);
  await page.route("**/api/nodes/*/shares", async (route) => {
    const body =
      route.request().method() === "PUT" ? (route.request().postDataJSON() as { email: string }) : null;
    if (body?.email !== ben) return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  await page.getByLabel("Recht von Ben Kurz").selectOption({ label: "Darf ansehen" });
  await page.getByLabel("Recht von Person 1").selectOption({ label: "Darf ansehen" });
  await expect(page.getByLabel("Recht von Person 1")).toHaveValue("view");
  await expect(page.getByRole("alert")).toHaveText("Recht von Ben Kurz nicht geändert: Gestört.");
});

test("on a phone the failure is in view at the person it is about, whose name can be read", async ({
  page,
  browser,
}, testInfo) => {
  const { id } = await start(page, browser, testInfo, false);
  await shareWithMore(page, browser, testInfo, id, 8);
  await page.setViewportSize({ width: 360, height: 640 });
  await openSharing(page);
  await goOffline(page);
  await press(page, "Freigabe für Person 8 entfernen");
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(`Freigabe für Person 8 nicht entfernt: ${UNREACHABLE}`);
  await expect(alert).toBeInViewport({ ratio: 1 });
  const name = page.getByRole("dialog").getByText("Person 8", { exact: true });
  expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("revoking a token stays locked until the list is up to date, and does not fail after it worked", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await openSettings(page);
  await press(page, "Schlüssel anlegen");
  const revoke = page.getByRole("button", { name: "Claude Code widerrufen" });
  await expect(revoke).toBeVisible();
  await page.route(/\/api\/tokens$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  const revoked = page.waitForResponse((response) => response.request().method() === "DELETE");
  await revoke.click();
  await revoked;
  await page.waitForTimeout(300);
  expect(await revoke.isDisabled()).toBe(true);
  await expect(revoke).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

/**
 * Der Browser hält sich für offline, der Server ist nicht zu erreichen. Anders als mit `setOffline` lädt die
 * Engine, was sie zum Umwandeln braucht; gibt zurück, wie das Netz wiederkommt.
 */
const loseServer = async (page: Page) => {
  await page.route(/\/api\//, (route) => route.abort("internetdisconnected"));
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  return async () => {
    await page.unroute(/\/api\//);
    await page.evaluate(() => {
      // Die eigene Eigenschaft verdeckt nur die des Browsers.
      Reflect.deleteProperty(navigator, "onLine");
      window.dispatchEvent(new Event("online"));
    });
  };
};

const writesTo = (page: Page, path: RegExp) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && path.test(new URL(request.url()).pathname)) sent.push(request.url());
  });
  return sent;
};

test("without a network a file in an older format is not converted and uploaded later", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/angebot.doc", "angebot.doc");
  await page.getByRole("link", { name: "angebot.doc", exact: true }).click();
  const convert = page.getByRole("button", { name: "Als .docx öffnen" });
  await expect(convert).toBeVisible();
  // Älter als die 10 s, die der Stand des Ordners gilt (main.tsx, staleTime).
  await page.waitForTimeout(10_500);
  const backOnline = await loseServer(page);
  await convert.click();
  await expect.soft(page.getByRole("alert")).toContainText(UNREACHABLE, { timeout: 15_000 });
  const sent = writesTo(page, /^\/api\/files$/);
  await backOnline();
  await page.waitForTimeout(2_000);
  expect(sent).toEqual([]);
});

test("without a network nothing goes to the archive later", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: `In ${E2E_ARCHIVE_NAME} ablegen …` }).click();
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  const backOnline = await loseServer(page);
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 5_000 });
  const sent = writesTo(page, /\/archive$/);
  await backOnline();
  await page.waitForTimeout(3_000);
  expect(sent).toEqual([]);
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
  await expect
    .soft(page.getByRole("alert"))
    .toHaveText("Keine Antwort vom Server: „Claude Code“ ist vielleicht schon widerrufen.", {
      timeout: 3_000,
    });
  await page.goto("/");
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.getByRole("button", { name: "Version 1 behalten" })).toBeVisible();
  await page.route(/\/api\/files\/[^/]+\/versions/, (route) => route.abort("connectionrefused"));
  await press(page, "Version 1 behalten");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
});

test("a failure at an account far down the list is in view together with the button that has the focus", async ({
  page,
  browser,
}, testInfo) => {
  const begun: Start = {
    page,
    browser,
    baseURL: undefined,
    ...(await start(page, browser, testInfo, false)),
  };
  await openAccounts(begun);
  // Zwölf Konten, Ben zuletzt.
  await page.route("**/api/admin/accounts", async (route) => {
    const list = (await (await route.fetch()).json()) as { id: string; email: string }[];
    const ben = list.find(({ email }) => email === begun.ben);
    const others = Array.from({ length: 11 }, (_, at) => ({
      ...ben,
      id: `x${at}`,
      email: `x${at}@example.org`,
    }));
    await route.fulfill({ json: [...others, ben] });
  });
  await page.setViewportSize({ width: 360, height: 640 });
  await openSettings(page);
  await expect(page.locator('li[data-account="x0@example.org"]')).toBeVisible();
  await page.route("**/api/admin/accounts/*/role", (route) => route.fulfill({ status: 500, json: {} }));
  await accountMenu(page, begun.ben, "Zum Admin machen");
  const button = page
    .locator(`li[data-account="${begun.ben}"]`)
    .getByRole("button", { name: /^Aktionen für/ });
  const alert = page.getByRole("alert");
  await expect
    .soft(alert)
    .toHaveText("Aktion für Ben Kurz fehlgeschlagen: Der Server antwortet nicht wie erwartet (HTTP 500).");
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(button).toBeFocused();
  await expect(button).toBeInViewport({ ratio: 1 });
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

/** Abmelden steht am Desktop unten in der Seitenleiste, am Handy im Menü hinter den Initialen. */
const SIGN_OUT = [
  { where: "on a desktop", width: 1280, open: async (_page: Page) => {}, role: "button" },
  {
    where: "on a phone",
    width: 360,
    open: (page: Page) => page.getByRole("button", { name: /, Konto$/ }).click(),
    role: "menuitem",
  },
] as const;

for (const { where, width, open, role } of SIGN_OUT)
  test(`signing out that fails says so ${where}, and the session stays`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 740 });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    const signOut = async () => {
      await open(page);
      await page.getByRole(role, { name: "Abmelden" }).click();
    };
    const alert = page.getByRole("alert");
    // Erst wenn die Seite steht: Ohne Netz lüde sie nicht zu Ende.
    await expect(page.getByRole("button", { name: "Neuer Ordner" })).toBeVisible();
    await goOffline(page);
    await signOut();
    await expect(alert).toHaveText(`Nicht abgemeldet: ${UNREACHABLE}`, { timeout: 3_000 });
    await expect(alert).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const sent = writesTo(page, /\/sign-out$/);
    await page.context().setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await page.waitForTimeout(2_000);
    expect(sent).toEqual([]);

    // Auch wenn der Server antwortet, aber gestört ist.
    await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 500, json: {} }));
    await signOut();
    await expect(alert).toHaveText(
      "Nicht abgemeldet: Das hat nicht geklappt. Bitte versuche es noch einmal.",
    );
    await page.unroute("**/api/auth/sign-out");
    await signOut();
    await expect(page).toHaveURL(/\/login/);
    await expect(alert).toHaveCount(0);
  });

test("a new name in the title that is not stored stays there with the reason, until it is or is given up", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const title = page.getByLabel("Dateiname");
  const notice = page.locator("header").getByRole("alert");
  const backOnline = await loseServer(page);
  await title.fill("Angebot 2026");
  await title.press("Enter");
  await expect.soft(notice).toHaveText(`Nicht umbenannt: ${UNREACHABLE}`, { timeout: 3_000 });
  await expect.soft(title).toHaveValue("Angebot 2026");
  // Andere Hinweise gehen nach 6 s; ginge dieser auch, sähe die Datei umbenannt aus.
  await page.waitForTimeout(7_000);
  await expect.soft(notice).toHaveText(`Nicht umbenannt: ${UNREACHABLE}`);
  await title.press("Escape");
  await expect(title).toHaveValue("hello");
  await expect(notice).toHaveCount(0);

  await title.fill("Angebot 2026");
  await title.press("Enter");
  await expect.soft(notice).toBeVisible();
  await backOnline();
  await title.press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(title).toHaveValue("Angebot 2026");
  await page.getByRole("button", { name: "Zurück" }).click();
  await expect(row(page, "Angebot 2026.docx")).toBeVisible();
});

/** Öffnet „hello.docx“ und hält jede Anfrage zum Umbenennen an, bis der Test sie beantwortet. */
const holdRenames = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const held: Route[] = [];
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    held.push(route);
  });
  const title = page.getByLabel("Dateiname");
  const send = async (name: string) => {
    const before = held.length;
    await title.fill(name);
    await title.press("Enter");
    await expect.poll(() => held.length).toBe(before + 1);
  };
  return { held, title, send, alert: page.locator("header").getByRole("alert") };
};

const renamed = (page: Page) =>
  page.waitForResponse((response) => response.request().method() === "PATCH" && response.ok());

test("an earlier rename that fails late does not touch the name stored since", async ({ page }, testInfo) => {
  const { held, title, send, alert } = await holdRenames(page, testInfo);
  await send("Erster");
  await send("Zweiter");
  const stored = renamed(page);
  await held[1]?.continue();
  await stored;
  await page.waitForTimeout(500);
  await held[0]?.abort("connectionrefused");
  await page.waitForTimeout(500);
  await expect.soft(title).toHaveValue("Zweiter");
  await expect(alert).toHaveCount(0);
});

test("a rename that fails while the next name is typed leaves the typing alone", async ({
  page,
}, testInfo) => {
  const { held, title, send, alert } = await holdRenames(page, testInfo);
  await send("Erster");
  await title.fill("Zweiter, noch nicht fert");
  await held[0]?.abort("connectionrefused");
  await expect(alert).toHaveText("Keine Antwort vom Server: „hello.docx“ ist vielleicht schon umbenannt.");
  await expect(title).toHaveValue("Zweiter, noch nicht fert");
});

test("a rename that works while the next name is typed leaves the typing alone", async ({
  page,
}, testInfo) => {
  const { held, title, send } = await holdRenames(page, testInfo);
  await send("Erster");
  await title.fill("Zweiter, noch nicht fert");
  const stored = renamed(page);
  await held[0]?.continue();
  await stored;
  await page.waitForTimeout(1_000);
  await expect(title).toHaveValue("Zweiter, noch nicht fert");
});

const openVersions = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  const data = await readFile("test-files/hello.docx");
  const saved = await page.request.put(`/api/files/${id}/content`, { data });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.reload();
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.getByRole("button", { name: "Version 1 wiederherstellen" })).toBeVisible();
};

test("the list of versions stays when it cannot be loaded again after a failure", async ({
  page,
}, testInfo) => {
  await openVersions(page, testInfo);
  let lists = 0;
  await page.route(/\/api\/files\/[^/]+\/versions/, (route) => {
    if (route.request().method() === "GET") lists += 1;
    return route.fulfill({ status: 500, json: {} });
  });
  await press(page, "Version 1 behalten");
  // Der erste Versuch und drei Wiederholungen (TanStack Query, `retry`), danach gilt die Liste als gescheitert.
  await expect.poll(() => lists, { timeout: 15_000 }).toBe(4);
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Version 1 behalten" })).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("Liste nicht aktualisiert: ");
});

test("restoring a version takes the message away that keeping it left", async ({ page }, testInfo) => {
  await openVersions(page, testInfo);
  await page.route(/\/api\/files\/[^/]+\/versions\/1(\/|$)/, async (route) => {
    if (route.request().url().endsWith("/restore"))
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.fulfill({ status: 500, json: {} });
  });
  await press(page, "Version 1 behalten");
  await expect(page.getByRole("alert")).toBeVisible();
  const asked = page.waitForRequest((request) => request.url().endsWith("/restore"));
  await press(page, "Version 1 wiederherstellen");
  await asked;
  await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 1_000 });
  await expect(page.getByRole("alert")).toHaveCount(1);
});

/** Zwei Klicks, bevor React den Knopf sperrt; so schnell ist ein Doppelklick auf einem langsamen Rechner. */
const clickTwice = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

for (const network of ["with", "without"] as const) {
  test(`a double click makes one access token ${network} a network`, async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await openSettings(page);
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/api\/tokens$/.test(request.url())) sent.push(request.url());
    });
    if (network === "without") await goOffline(page);
    await clickTwice(page, "Schlüssel anlegen");
    await page.waitForTimeout(1_000);
    await page.context().setOffline(false);
    await page.waitForTimeout(1_500);
    expect(sent).toHaveLength(1);
    const { length } = (await (await page.request.get("/api/tokens")).json()) as unknown[];
    expect(length).toBe(network === "with" ? 1 : 0);
  });

  test(`a double click makes one invite link ${network} a network`, async ({ page, browser }, testInfo) => {
    const { id } = await start(page, browser, testInfo, false);
    await openSharing(page);
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/invites$/.test(request.url())) sent.push(request.url());
    });
    if (network === "without") await goOffline(page);
    await clickTwice(page, "Link erstellen");
    await page.waitForTimeout(1_000);
    await page.context().setOffline(false);
    await page.waitForTimeout(1_500);
    expect(sent).toHaveLength(1);
    const { length } = (await (await page.request.get(`/api/nodes/${id}/invites`)).json()) as unknown[];
    expect(length).toBe(network === "with" ? 1 : 0);
  });
}

test("in the settings a failure comes into view", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await openSettings(page);
  await goOffline(page);
  const create = page.getByRole("button", { name: "Schlüssel anlegen" });
  // Der Knopf gerade noch am unteren Rand, die Meldung darunter.
  const box = await create.boundingBox();
  const height = Math.ceil((box?.y ?? 0) + (box?.height ?? 0)) + 4;
  await page.setViewportSize({ width: 1280, height });
  await create.click();
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
});

test("on a phone the failure comes into view at a person at the lower edge of the dialog", async ({
  page,
  browser,
}, testInfo) => {
  const { id } = await start(page, browser, testInfo, false);
  await shareWithMore(page, browser, testInfo, id, 8);
  await page.setViewportSize({ width: 360, height: 640 });
  await openSharing(page);
  const remove = page.getByRole("button", { name: "Freigabe für Person 5 entfernen", exact: true });
  // Der Knopf gerade noch am unteren Rand des Dialogs, die Meldung darunter.
  await remove.evaluate((button) => {
    const dialog = button.closest("dialog") as HTMLElement;
    dialog.scrollTop += button.getBoundingClientRect().bottom + 4 - dialog.getBoundingClientRect().bottom;
  });
  await expect(remove).toBeInViewport({ ratio: 1 });
  await goOffline(page);
  await remove.click();
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(`Freigabe für Person 5 nicht entfernt: ${UNREACHABLE}`);
  await expect(alert).toBeInViewport({ ratio: 1, timeout: 3_000 });
});

test("on a phone the failure to delete an invite link is in view with the link it is about", async ({
  page,
  browser,
}, testInfo) => {
  const { id } = await start(page, browser, testInfo, false);
  for (let at = 0; at < 8; at += 1)
    await page.request.post(`/api/nodes/${id}/invites`, { data: { role: "view", days: 7 } });
  await page.setViewportSize({ width: 360, height: 640 });
  await openSharing(page);
  const remove = page.getByRole("button", { name: "Link löschen" }).last();
  await remove.scrollIntoViewIfNeeded();
  await goOffline(page);
  await remove.click();
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(`Link nicht gelöscht: ${UNREACHABLE}`);
  await expect.soft(alert).toBeInViewport({ ratio: 1, timeout: 3_000 });
  await expect(remove).toBeInViewport({ ratio: 1, timeout: 3_000 });
});

test("a list of accounts that cannot be loaded does not move the page away from the field in use", async ({
  page,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  await signUp(page, anna);
  runSql([
    {
      sql: `insert into account_status (user_id, role) select id, 'admin' from user where email = ?
            on conflict (user_id) do update set role = 'admin'`,
      params: [anna.email],
    },
  ]);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.route("**/api/admin/accounts", (route) => route.fulfill({ status: 500, json: {} }));
  await openSettings(page);
  const field = page.locator('input[type="password"]').first();
  await field.fill("geheim");
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(field).toBeInViewport({ ratio: 1 });
  // Nach drei Wiederholungen (TanStack Query, `retry`) gilt die Liste als gescheitert; niemand hat etwas ausgelöst.
  await expect(page.getByRole("region", { name: "Konten" }).getByRole("alert")).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
});

test("without a network the list of links says that it is not up to date", async ({
  page,
  browser,
}, testInfo) => {
  const { id } = await start(page, browser, testInfo, false);
  await page.request.post(`/api/nodes/${id}/invites`, { data: { role: "view", days: 7 } });
  await openSharing(page);
  await expect(page.getByRole("button", { name: "Link löschen" })).toBeVisible();
  await goOffline(page);
  await press(page, "Link löschen");
  await expect(page.getByRole("alert")).toHaveText(`Link nicht gelöscht: ${UNREACHABLE}`);
  await expect(
    page.getByRole("dialog").getByRole("status").filter({ hasText: "Liste nicht aktualisiert" }),
  ).toHaveCount(1);
});

test("on a phone the failure to make an invite link comes into view", async ({ page, browser }, testInfo) => {
  const { id } = await start(page, browser, testInfo, false);
  await shareWithMore(page, browser, testInfo, id, 6);
  await page.setViewportSize({ width: 360, height: 640 });
  await openSharing(page);
  const create = page.getByRole("button", { name: "Link erstellen" });
  await create.evaluate((button) => {
    const dialog = button.closest("dialog") as HTMLElement;
    dialog.scrollTop += button.getBoundingClientRect().bottom + 4 - dialog.getBoundingClientRect().bottom;
  });
  await expect(create).toBeInViewport({ ratio: 1 });
  await goOffline(page);
  await create.click();
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(UNREACHABLE);
  await expect(alert).toBeInViewport({ ratio: 1, timeout: 3_000 });
});

/** Zwölf Konten, Ben zuletzt; `name` heißt er in der Liste. */
const manyAccounts = async (page: Page, email: string, name: string) => {
  await page.route("**/api/admin/accounts", async (route) => {
    const list = (await (await route.fetch()).json()) as { id: string; email: string }[];
    const ben = { ...list.find((entry) => entry.email === email), name };
    const others = Array.from({ length: 11 }, (_, at) => ({
      ...ben,
      id: `x${at}`,
      email: `x${at}@example.org`,
      name: `Konto ${at}`,
    }));
    await route.fulfill({ json: [...others, ben] });
  });
  await page.route("**/api/admin/accounts/*/role", (route) => route.fulfill({ status: 500, json: {} }));
};

/** Ob die Mitte des Elements mit dem Fokus zu sehen ist oder etwas darüber liegt (WCAG 2.4.11). */
const focusIsFree = (page: Page) =>
  page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused) return false;
    const { x, y, width, height } = focused.getBoundingClientRect();
    return focused.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

for (const width of [360, 1280])
  test(`a failure at an account hides nothing that has the focus on the way back (${width} px)`, async ({
    page,
    browser,
  }, testInfo) => {
    const begun: Start = {
      page,
      browser,
      baseURL: undefined,
      ...(await start(page, browser, testInfo, false)),
    };
    await openAccounts(begun);
    await manyAccounts(page, begun.ben, "Ben Kurz");
    await page.setViewportSize({ width, height: 640 });
    await openSettings(page);
    await accountMenu(page, begun.ben, "Zum Admin machen");
    await expect(page.getByRole("alert")).toBeVisible();
    const covered: string[] = [];
    for (let step = 0; step < 11; step += 1) {
      await page.keyboard.press("Shift+Tab");
      if (!(await focusIsFree(page)))
        covered.push(`${await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))}`);
    }
    expect(covered).toEqual([]);
  });

test("with text at 200 % a failure at an account with a long name leaves its button free", async ({
  page,
  browser,
}, testInfo) => {
  const begun: Start = {
    page,
    browser,
    baseURL: undefined,
    ...(await start(page, browser, testInfo, false)),
  };
  await openAccounts(begun);
  await manyAccounts(
    page,
    begun.ben,
    "Maximiliane-Alexandra von Hohenstein-Wittelsbach (Buchhaltung und Einkauf)",
  );
  await page.setViewportSize({ width: 360, height: 640 });
  await openSettings(page);
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await accountMenu(page, begun.ben, "Zum Admin machen");
  await expect(page.getByRole("alert")).toBeVisible();
  // Wer die Zeile ins Bild holt, muss sie auch sehen.
  const button = page
    .locator(`li[data-account="${begun.ben}"]`)
    .getByRole("button", { name: /^Aktionen für/ });
  await button.evaluate((element) => element.scrollIntoView({ block: "nearest" }));
  await expect(button).toBeFocused();
  expect(await focusIsFree(page)).toBe(true);
});

for (const moved of [false, true])
  test(`when the account is gone, the failure ${moved ? "leaves the page at the field in use" : "comes into view"}`, async ({
    page,
    browser,
  }, testInfo) => {
    const begun: Start = {
      page,
      browser,
      baseURL: undefined,
      ...(await start(page, browser, testInfo, false)),
    };
    await openAccounts(begun);
    // Zwanzig Konten und Ben zuletzt; nach der Aktion kommt die Liste ohne ihn, aber erst, wenn der Test es sagt.
    const list = Promise.withResolvers<void>();
    let gone = false;
    await page.route("**/api/admin/accounts", async (route) => {
      const stored = (await (await route.fetch()).json()) as { email: string }[];
      const ben = stored.find(({ email }) => email === begun.ben);
      const others = Array.from({ length: 20 }, (_, at) => ({
        ...ben,
        id: `x${at}`,
        email: `x${at}@example.org`,
      }));
      if (gone) await list.promise;
      await route.fulfill({ json: gone ? others : [...others, ben] });
    });
    await page.route("**/api/admin/accounts/*/role", (route) => {
      gone = true;
      const error = { kind: "not_found", code: "account_not_found", message: "Gone." };
      return route.fulfill({ status: 404, json: { error } });
    });
    await page.setViewportSize({ width: 360, height: 640 });
    await openSettings(page);
    await accountMenu(page, begun.ben, "Zum Admin machen");
    const alert = page.getByRole("alert");
    await expect(alert).toBeInViewport({ ratio: 1 });
    const field = page.getByLabel("Aktuelles Passwort");
    if (moved) await field.click();
    list.resolve();
    await expect(page.locator(`li[data-account="${begun.ben}"]`)).toHaveCount(0);
    await expect(alert).toHaveText("Aktion für Ben Kurz fehlgeschlagen: Dieses Konto gibt es nicht.");
    if (moved) await expect(field).toBeFocused();
    await expect(moved ? field : alert).toBeInViewport({ ratio: 1, timeout: 3_000 });
  });
