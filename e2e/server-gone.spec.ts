import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createDocument,
  createFile,
  credentialsFor,
  documentText,
  expectEditorReady,
  goOffline,
  goOnline,
  openFileId,
  openOwnFolder,
  row,
  signUp,
  upload,
} from "./app";
import { violations } from "./axe";
import { E2E_KONTEXT_URL } from "./kontext";
import { secondPerson, shareWith } from "./share";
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

test("a part of the app that is gone after an update comes with a reload", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  // So antwortet der Server auf eine Datei, die es nicht mehr gibt (apps/server/src/web.ts).
  const part = /\/text-page[^/]*$/;
  await page.route(part, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await createFile(page, "Textdatei", "Notiz");
  await expect(page.getByRole("alert")).toHaveText(
    "Die App hat nicht vollständig geladen. Vielleicht gibt es eine neue Version.",
  );
  const reload = page.getByRole("button", { name: "Neu laden" });

  // Ohne Server lädt er nicht neu: Da stünde nur die Fehlerseite des Browsers.
  await page.route(SESSION, (route) => route.abort());
  await reload.click();
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
  await expect(reload).toBeFocused();
  await page.unroute(SESSION);
  await page.unroute(part);
  await reload.click();
  await expect(page.getByTestId("text-editor")).toBeVisible();
});

test("a page that breaks inside the frame keeps the navigation", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.evaluate(() => {
    Object.defineProperty(Intl, "DateTimeFormat", {
      value: () => {
        throw new Error("kaputt");
      },
    });
  });
  await page.getByRole("link", { name: "Zuletzt" }).click();
  await expect(page.getByRole("alert")).toContainText("In der App ist ein Fehler aufgetreten.");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Papierkorb" })).toBeVisible();
  await page.getByRole("button", { name: "Neu laden" }).click();
  await expect(heading(page)).toHaveText("Zuletzt");
});

test("the page to sign, which never asks who is signed in, comes with a reload, too", async ({ page }) => {
  const request = {
    fileName: "Vertrag.pdf",
    requesterName: "Anna Berger",
    signerName: "Clara Diehl",
    expiresAt: "2099-02-01T00:00:00Z",
    fields: [],
    waitingFor: 0,
    hasEmail: false,
    mailed: false,
    logsIp: false,
  };
  await page.route("**/api/sign/*", async (route) => {
    await page.evaluate(() => {
      Object.defineProperty(Intl, "DateTimeFormat", {
        value: () => {
          throw new Error("kaputt");
        },
      });
    });
    await route.fulfill({ json: request });
  });
  await page.goto("/sign/irgendeiner");
  await expect(page.getByRole("alert")).toContainText("In der App ist ein Fehler aufgetreten.");
  const loaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Neu laden" }).click();
  await loaded;
});

/** Anna ist sechs Minuten im Editor, und in einem anderen Tab desselben Browsers meldet sich Ben an. */
const benSignsInMeanwhile = async (
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  testInfo: TestInfo,
) => {
  const anna = credentialsFor(testInfo);
  const ben = { ...anna, name: "Ben Kurz", email: `ben-${anna.email}` };
  await page.clock.install();
  await openOwnFolder(page, testInfo);
  await createFile(page, "Textdatei", "Notiz");
  await expect(page.getByTestId("text-editor")).toBeVisible();
  const other = await browser.newContext(baseURL ? { baseURL } : {});
  await signUp(await other.newPage(), ben);
  // Alle Tabs eines Browsers teilen sich das Cookie.
  const signedIn = await page.request.post("/api/auth/sign-in/email", {
    data: ben,
    headers: { origin: new URL(page.url()).origin },
  });
  expect(signedIn.ok(), await signedIn.text()).toBe(true);
  await page.clock.fastForward("06:00");
};

test("back shows the person who signed in in another tab meanwhile", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await benSignsInMeanwhile(page, browser, baseURL, testInfo);
  await back(page);
  // Gleich auf der ersten Seite: Auch ungespeicherter Text gehört der Person, die sie nennt (lib/text-drafts.ts).
  await expect(page.getByTestId("user-name")).toHaveText("Ben Kurz");
});

test("back without a network names the person who is signed in once the server answers again", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await benSignsInMeanwhile(page, browser, baseURL, testInfo);
  await goOffline(page);
  await back(page);
  await expect(page.getByTestId("user-name")).toHaveText("Anna Berger");
  // „Zuletzt“ beantwortet der Server auch Ben, Annas Ordner nicht.
  await page.getByRole("link", { name: "Zuletzt" }).click();
  await expect(page.getByRole("main")).toContainText(UNREACHABLE);
  await goOnline(page);
  await expect(page.getByTestId("user-name")).toHaveText("Ben Kurz");
});

test("a document stays open when someone else signed in and the server answers again", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createDocument(page, "Brief");
  await expectEditorReady(page, errors);
  const ben = await secondPerson(browser, testInfo);
  await shareWith(page, ben.email, "Darf bearbeiten");
  await page.getByRole("button", { name: "Zurück" }).first().click();
  await expect(row(page, "Brief.docx")).toBeVisible();
  // Nur die Uhr der Seite: Mit `page.clock` kommt Getipptes nicht in der Engine an.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 6 * 60_000;
  });
  await page.route(SESSION, (route) => route.fulfill({ status: 503, body: "Gestört." }));
  await page.getByRole("link", { name: "Brief.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.type("Erster Satz. ");
  await expect.poll(() => documentText(page)).toContain("Erster Satz.");
  const signedIn = await page.request.post("/api/auth/sign-in/email", {
    data: { email: ben.email, password: credentialsFor(testInfo).password },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(signedIn.ok(), await signedIn.text()).toBe(true);
  await page.unroute(SESSION);
  // Nach dem Speichern lädt die App die Datei neu: Der Server antwortet wieder.
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-status", "ready");
  await expect.poll(() => documentText(page)).toContain("Erster Satz.");
});

test("in Kontext's frame a session that ended long ago is renewed without a question", async ({ page }) => {
  await page.goto(`${E2E_KONTEXT_URL}/login?return=/health`);
  await page.getByLabel("E-Mail bei Kontext").fill(`lange-${Date.now()}@weber.test`);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
  await page.clock.install();
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await expect(frame.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  await page.clock.fastForward("30:00");
  await page.context().clearCookies({ name: /^schreibzeug\./ });
  await page.evaluate(() =>
    (window as unknown as { tell: (message: unknown) => void }).tell({
      source: "kontext",
      type: "navigate",
      path: "/recent",
    }),
  );
  await expect(frame.getByRole("heading", { name: "Zuletzt" })).toBeVisible();
});

test("an invitation can be accepted once the network is back", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Textdatei", "Notiz");
  await expect(page.getByTestId("text-editor")).toBeVisible();
  const made = await page.request.post(`/api/nodes/${openFileId(page)}/invites`, {
    data: { role: "view", days: 7 },
  });
  const { token } = (await made.json()) as { token: string };
  await page.route(SESSION, (route) => route.abort());
  await page.goto(`/invite/${token}`);
  await expect(page.getByTestId("invitation")).toBeVisible();
  // Bis die Wiederholungen von TanStack Query zu Ende sind.
  await page.waitForTimeout(9_000);
  await page.unroute(SESSION);
  await goOffline(page);
  await goOnline(page);
  await expect(page.getByRole("button", { name: /annehmen|öffnen/i })).toBeVisible();
});
