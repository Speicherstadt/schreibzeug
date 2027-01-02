import { expect, type FrameLocator, type Page } from "@playwright/test";
import {
  type Credentials,
  createFile,
  credentialsFor,
  openFileId,
  openOwnFolder,
  signUp,
  storedDocx,
} from "./app";
import { violations } from "./axe";
import { runSql } from "./database";
import { E2E_EMBEDDED_URL, E2E_KONTEXT_URL } from "./kontext";
import { test } from "./test";

/** Ungespeicherter Text übersteht die Anmeldung im selben Tab, aber nur für dasselbe Konto (#421, docs/internals/text-internals.md). */

const text = (page: Page) => page.getByTestId("text-editor").locator(".cm-content");
const status = (page: Page) => page.getByTestId("editor-status");

/** Tippt nach dem Ende der Sitzung weiter und kehrt in den Tab zurück, was zur Anmeldung führt. */
const typeWithoutSession = async (page: Page, endSession: () => unknown) => {
  await createFile(page, "Textdatei", "Notiz");
  await expect(text(page)).toBeVisible();
  const fileId = openFileId(page);
  // Danach gilt die Datei als veraltet (main.tsx staleTime): Zurück im Fenster fragt die App neu nach ihr.
  await page.waitForTimeout(10_500);
  await endSession();
  await text(page).click();
  await page.keyboard.type("nur hier");
  await expect(page.getByTestId("save-notice")).toContainText("melde dich an");
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
  return fileId;
};

const endSessions = (email: string) =>
  runSql([
    { sql: "delete from session where user_id = (select id from user where email = ?)", params: [email] },
  ]);

const signInAgain = async (page: Page, { email, password }: Credentials) => {
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
};

/** Was die Anmeldeseite von selbst über wartenden Text sagt (#778). */
const waitingHint = (page: Page | FrameLocator) =>
  page
    .getByRole("main")
    .getByText("Deine letzten Änderungen in einer Textdatei sind noch nicht gespeichert.");

/** Die Zeilen, die schon vor dem Wechsel der Seite da sind: Nur was in sie kommt, sagt ein Screenreader sicher an. */
const statusLines = (page: Page) =>
  page.evaluateHandle(() => [...document.querySelectorAll('[role="status"]')]);

/** Was der Browser für den Tab und die Seite aufbewahrt, womöglich auf der Platte. */
const kept = (page: Page) =>
  page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));

const stored = async (page: Page, fileId: string) => new TextDecoder().decode(await storedDocx(page, fileId));

test("unsaved text is there again and saved after signing in again in the same tab", async ({
  page,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await openOwnFolder(page, testInfo);
  const lines = await statusLines(page);
  const fileId = await typeWithoutSession(page, () => endSessions(person.email));
  expect(await kept(page)).not.toContain("nur hier");
  await expect(waitingHint(page)).toContainText("Mit demselben Konto");
  await expect
    .poll(() =>
      lines.evaluate((all) => all.filter((line) => line.isConnected).map((line) => line.textContent)),
    )
    .toContain(await waitingHint(page).textContent());
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page, "main")).toEqual([]);
  }

  await signInAgain(page, person);
  await expect(page).toHaveURL(/\/edit\//);
  await expect(text(page)).toHaveText("nur hier");
  await expect(status(page)).toHaveText("Gespeichert");
  expect(await stored(page, fileId)).toBe("nur hier");
});

test("asks when someone saved the file before the person signed in again", async ({
  page,
  browser,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await openOwnFolder(page, testInfo);
  const fileId = await typeWithoutSession(page, () => endSessions(person.email));
  const elsewhere = await browser.newPage();
  const origin = new URL(page.url()).origin;
  const signedIn = await elsewhere.request.post(`${origin}/api/auth/sign-in/email`, {
    data: { email: person.email, password: person.password },
    headers: { origin },
  });
  expect(signedIn.ok()).toBe(true);
  const saved = await elsewhere.request.put(`${origin}/api/files/${fileId}/content`, { data: "Von nebenan" });
  expect(saved.ok()).toBe(true);
  await elsewhere.close();

  await signInAgain(page, person);
  const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
  await expect(dialog).toBeVisible();
  await expect(text(page)).toHaveText("nur hier");
  expect(await stored(page, fileId)).toBe("Von nebenan");
  await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
  await expect(page).not.toHaveURL(new RegExp(fileId));
  await expect(text(page)).toHaveText("nur hier");
  expect(await stored(page, fileId)).toBe("Von nebenan");
});

test("whoever signs in instead gets none of the unsaved text, nor does it wait for later", async ({
  page,
  browser,
}, testInfo) => {
  const anna = credentialsFor(testInfo);
  const ben = { ...anna, name: "Ben", email: `ben-${anna.email}` };
  const other = await browser.newPage();
  await signUp(other, ben);
  await other.close();
  await openOwnFolder(page, testInfo);
  // Ben darf die Datei auch bearbeiten: Der Server allein hielte ihm den Text nicht vor.
  const fileId = await typeWithoutSession(page, async () => {
    const share = await page.request.put(`/api/nodes/${openFileId(page)}/shares`, {
      data: { email: ben.email, role: "edit" },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(share.ok()).toBe(true);
    endSessions(anna.email);
  });

  await signInAgain(page, ben);
  await expect(page).toHaveURL(/\/edit\//);
  await expect(text(page)).toBeVisible();
  await expect(text(page)).not.toContainText("nur hier");
  await page.waitForTimeout(3_000);
  expect(await stored(page, fileId)).toBe("");

  await page.evaluate(() =>
    fetch("/api/auth/sign-out", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    }),
  );
  await page.goto(`/edit/${fileId}`);
  await expect(page.getByLabel("Passwort")).toBeVisible();
  await expect(waitingHint(page)).toHaveCount(0);
  await signInAgain(page, anna);
  await expect(text(page)).toBeVisible();
  await expect(text(page)).not.toContainText("nur hier");
});

/** Meldet sich über Kontext an, tippt ohne Sitzung weiter und steht dann wieder vor der Anmeldung. */
const typeWithoutKontextSession = async (page: Page) => {
  await page.goto(`${E2E_KONTEXT_URL}/login?return=/health`);
  await page
    .getByLabel("E-Mail bei Kontext")
    .fill(`text-${Date.now()}-${test.info().workerIndex}@weber.test`);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
  const withKontext = page.getByRole("button", { name: "Anmelden mit Kontext" });
  await page.goto(`${E2E_EMBEDDED_URL}/login`);
  await withKontext.click();
  await expect(page.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  await typeWithoutSession(page, () => page.context().clearCookies({ name: /^schreibzeug\./ }));
  return withKontext;
};

test("unsaved text survives the way through Kontext's sign-in and leaves nothing in the browser", async ({
  page,
}) => {
  const withKontext = await typeWithoutKontextSession(page);
  await withKontext.click();
  await expect(page).toHaveURL(/\/edit\//);
  await expect(text(page)).toHaveText("nur hier");
  await expect(status(page)).toHaveText("Gespeichert");
  expect(await kept(page)).not.toContain("nur hier");
});

test("Kontext keeps the mark while text waits for the sign-in in its frame, until it is saved (#778)", async ({
  page,
}) => {
  await page.goto(`${E2E_KONTEXT_URL}/login?return=/health`);
  await page.getByLabel("E-Mail bei Kontext").fill(`rahmen-${Date.now()}@weber.test`);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  const marks = () =>
    page.evaluate(() =>
      (window as unknown as { received: { type: string; unsaved?: boolean }[] }).received
        .filter(({ type }) => type === "unsaved")
        .map(({ unsaved }) => unsaved),
    );
  await frame.getByRole("button", { name: "Neu", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Textdatei" }).click();
  await frame.getByRole("dialog").getByRole("textbox").fill("Notiz");
  await frame.getByRole("button", { name: "Anlegen und öffnen" }).click();
  const content = frame.getByTestId("text-editor").locator(".cm-content");
  await expect(content).toBeVisible();
  await page.waitForTimeout(10_500);
  await page.context().clearCookies({ name: /^schreibzeug\./ });
  await content.click();
  await page.keyboard.type("nur hier");
  await expect(frame.getByTestId("save-notice")).toContainText("melde dich an");
  expect((await marks()).at(-1)).toBe(true);
  const typed = (await marks()).length;
  await content.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(waitingHint(frame)).toBeVisible();
  // Auch nicht für einen Augenblick dazwischen: Kontext hielte das Modul sonst für fertig.
  await expect.poll(async () => (await marks()).length).toBeGreaterThan(typed);
  expect((await marks()).slice(typed)).not.toContain(false);

  await frame.getByRole("button", { name: "Anmelden mit Kontext" }).click();
  await expect(content).toHaveText("nur hier");
  await expect(frame.getByTestId("editor-status")).toHaveText("Gespeichert");
  await expect.poll(async () => (await marks()).at(-1)).toBe(false);
  const untilSaved = (await marks()).slice(typed);
  expect(untilSaved.slice(0, untilSaved.lastIndexOf(true))).not.toContain(false);

  // Meldet Kontext ab, wartet nichts mehr: wie beim eigenen Abmelden (use-sign-out.ts).
  await page.route("**/api/files/*/content*", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.fallback(),
  );
  await content.click();
  await page.keyboard.type("und mehr");
  await expect.poll(async () => (await marks()).at(-1)).toBe(true);
  await page.evaluate(() =>
    (window as unknown as { tell: (message: unknown) => void }).tell({ source: "kontext", type: "logout" }),
  );
  await expect(frame.getByLabel("Passwort")).toBeVisible();
  await expect(waitingHint(frame)).toHaveCount(0);
  await expect.poll(async () => (await marks()).at(-1)).toBe(false);
});

/** Die Desktop-App fragt die Seite, bevor sie ein Fenster schließt (apps/desktop src-tauri/src/asking.rs). */
const asDesktopApp = (page: Page) =>
  page.addInitScript(() => Object.assign(window, { schreibzeugDesktop: true }));
const mayClose = (page: Page) =>
  page.evaluate(() => (window as { schreibzeugMayClose?: () => unknown }).schreibzeugMayClose?.());
/** Ob die Schreibmarke beim Feld steht, das den Fokus hat, und nicht im Dialog oder nirgends. */
const isCaretInField = (page: Page) =>
  page.evaluate(() => Boolean(document.getSelection()?.anchorNode?.contains(document.activeElement)));
const question = (page: Page) => page.getByRole("dialog", { name: "Noch nicht gespeichert" });

test("the desktop app asks before it closes the sign-in while text waits for it (#762)", async ({
  page,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const fileId = await typeWithoutSession(page, () => endSessions(person.email));
  expect(await mayClose(page)).toBe("asking");
  await expect(question(page)).toContainText("„Notiz.txt“");
  await expect(question(page)).not.toContainText("Kopie");
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  expect(await mayClose(page)).toBe("stays");
  // Kam die Frage mitten im Tippen, geht es nach einem Mausklick dort weiter.
  await page.waitForTimeout(1_100);
  await page.getByLabel("Passwort").click();
  await page.keyboard.type("geheim");
  expect(await mayClose(page)).toBe("asking");
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  // Playwright tippt am Eingabeweg des Systems vorbei: Echte Tasten brauchen die Schreibmarke im Feld.
  await expect(question(page)).toHaveCount(0);
  expect(await isCaretInField(page)).toBe(true);
  await page.keyboard.type("nis");
  await expect(page.getByLabel("Passwort")).toHaveValue("geheimnis");
  // Ebenso, wer erst in den Dialog klickt und ihn dann mit Escape schließt.
  await page.waitForTimeout(1_100);
  expect(await mayClose(page)).toBe("asking");
  await question(page).getByRole("paragraph").click();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  expect(await isCaretInField(page)).toBe(true);
  await page.keyboard.type("se");
  await expect(page.getByLabel("Passwort")).toHaveValue("geheimnisse");

  await signInAgain(page, person);
  await expect(text(page)).toHaveText("nur hier");
  await expect(status(page)).toHaveText("Gespeichert");
  expect(await stored(page, fileId)).toBe("nur hier");
  expect(await mayClose(page)).toBe(true);
});

test("closing the sign-in without saving lets the window go at once (#762)", async ({ page }, testInfo) => {
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  await typeWithoutSession(page, () => endSessions(credentialsFor(testInfo).email));
  expect(await mayClose(page)).toBe("asking");
  await question(page).getByRole("button", { name: "Ohne Speichern schließen" }).click();
  await expect.poll(() => mayClose(page)).toBeUndefined();
});

test("the text still waits when the file does not load after signing in (#762)", async ({
  page,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const fileId = await typeWithoutSession(page, () => endSessions(person.email));
  await page.route(`**/api/files/${fileId}/content*`, (route) => route.abort());
  await signInAgain(page, person);
  await expect(page).toHaveURL(/\/edit\//);
  // Die Ansage gilt nur vor der Anmeldung: Danach riete sie, was schon getan ist, obwohl der Text noch wartet.
  await expect(page.getByRole("status").filter({ hasText: "Deine letzten Änderungen" })).toHaveCount(0, {
    timeout: 3_000,
  });
  await expect(text(page)).toHaveCount(0);
  expect(await mayClose(page)).toBe("asking");
});

test("looking at an older version does not take the text that waits for the newest one (#762)", async ({
  page,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const fileId = await typeWithoutSession(page, async () => {
    // Eine zweite Version mit demselben Inhalt: Nur die erste ist dann eine ältere.
    const saved = await page.request.put(`/api/files/${openFileId(page)}/content`, { data: Buffer.alloc(0) });
    expect(saved.ok()).toBe(true);
    endSessions(person.email);
  });
  const newest = `**/api/files/${fileId}/content`;
  await page.route(newest, (route) => route.abort());
  await signInAgain(page, person);
  await expect(page).toHaveURL(/\/edit\//);
  // Ohne neu zu laden, wie aus der Liste der Versionen: Neu geladen wäre der Text weg.
  const goTo = (path: string) =>
    page.evaluate((to) => {
      history.pushState({}, "", to);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  await goTo(`/edit/${fileId}?version=1`);
  await expect(text(page)).toBeVisible();
  await expect(text(page)).not.toContainText("nur hier");
  expect(await mayClose(page)).toBe("asking");
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  await page.unroute(newest);
  await goTo(`/edit/${fileId}`);
  await expect(text(page)).toHaveText("nur hier");
  await expect(status(page)).toHaveText("Gespeichert");
  expect(await stored(page, fileId)).toBe("nur hier");
});

test("closing the editor without saving asks only once, however old the session is (#762)", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Textdatei", "Notiz");
  await expect(text(page)).toBeVisible();
  // So lange hält TanStack Query, was niemand mehr braucht (gcTime): Danach fragt jeder Weg neu nach der Sitzung.
  await page.clock.fastForward("06:00");
  endSessions(credentialsFor(testInfo).email);
  await text(page).click();
  await page.keyboard.type("nur hier");
  await expect(page.getByTestId("save-notice")).toContainText("melde dich an");
  await expect.poll(() => mayClose(page)).toBe("asking");
  await question(page).getByRole("button", { name: "Ohne Speichern schließen" }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(text(page)).toHaveCount(0);
  expect(await mayClose(page)).toBeUndefined();
  await expect(question(page)).toHaveCount(0);
});

test("says that the text is gone when the person may only read the file after signing in (#762)", async ({
  page,
}, testInfo) => {
  const person = credentialsFor(testInfo);
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const fileId = await typeWithoutSession(page, () => endSessions(person.email));
  // Wie eine fremde Datei, für die es inzwischen nur noch ein Leserecht gibt.
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body: body.includes(fileId) ? body.replaceAll('"role":"owner"', '"role":"view"') : body,
    });
  });
  await signInAgain(page, person);
  await expect(page.getByTestId("editor-notice")).toContainText("Du darfst diese Datei nur noch ansehen");
  await expect(text(page)).not.toContainText("nur hier");
  expect(await mayClose(page)).toBe(true);
});

test("the desktop app still asks while the way to the other service is being asked for (#762)", async ({
  page,
}) => {
  await asDesktopApp(page);
  const withKontext = await typeWithoutKontextSession(page);
  // Bis der Server antwortet, steht die Anmeldeseite noch da.
  const isAskedFor = page.waitForRequest("**/api/auth/sign-in/**");
  const answer = Promise.withResolvers<void>();
  await page.route("**/api/auth/sign-in/**", async (route) => {
    await answer.promise;
    await route.continue();
  });
  await withKontext.click();
  await isAskedFor;
  expect(await mayClose(page)).toBe("asking");
  await expect(question(page)).toContainText("„Notiz.txt“");
  // Ginge die Seite jetzt, hätte niemand geantwortet, und die App schlösse das Fenster.
  const isAnswered = page.waitForResponse("**/api/auth/sign-in/**");
  answer.resolve();
  await isAnswered;
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/login/);
  await expect(question(page)).toBeVisible();
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  // Erst muss die App davon erfahren, dann geht die Seite: Unterwegs käme keine Antwort mehr an.
  expect(await mayClose(page)).toBe("stays");
  await expect(page).toHaveURL(/\/edit\//);
  await expect(text(page)).toHaveText("nur hier");
});

test("the desktop app's question also stops a page that is already on its way to the other service (#762)", async ({
  page,
}) => {
  await asDesktopApp(page);
  const withKontext = await typeWithoutKontextSession(page);
  const answer = Promise.withResolvers<void>();
  const isOnItsWay = page.waitForRequest(`${E2E_KONTEXT_URL}/authorize**`);
  await page.route(`${E2E_KONTEXT_URL}/authorize**`, async (route) => {
    await answer.promise;
    // Hat die Seite den Weg abgebrochen, wartet darauf niemand mehr.
    await route.continue().catch(() => {});
  });
  // Die Seite fragt sich selbst: Auf dem Weg hinaus nimmt Chromium von Playwright keinen Aufruf an.
  await page.evaluate(() =>
    window.addEventListener(
      "click",
      () =>
        setTimeout(() => (window as { schreibzeugMayClose?: () => unknown }).schreibzeugMayClose?.(), 1_500),
      { once: true },
    ),
  );
  await withKontext.click({ noWaitAfter: true });
  await isOnItsWay;
  await page.waitForTimeout(2_500);
  answer.resolve();
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/login/);
  await expect(question(page)).toBeVisible();
  // Danach beginnt der Weg von vorn. Scheitert er, sagt es die Seite, und man kann es noch einmal versuchen.
  await page.route("**/api/auth/sign-in/**", (route) => route.abort(), { times: 1 });
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  await expect(page.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await withKontext.click();
  await expect(page).toHaveURL(/\/edit\//);
  await expect(text(page)).toHaveText("nur hier");
});

test("staying while the file's name is being typed does not rename it once more (#762)", async ({
  page,
}, testInfo) => {
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Textdatei", "Notiz");
  const renames: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    if (request.method() === "PATCH") renames.push(request.postDataJSON());
    return route.fulfill({ status: 500, body: "{}" });
  });
  await text(page).click();
  await page.keyboard.type("nur hier");
  const name = page.getByLabel("Dateiname");
  await name.fill("Plan");
  await expect.poll(() => mayClose(page)).toBe("asking");
  // Die Rückfrage nahm dem Feld den Fokus: Das allein benennt um, wie jedes Verlassen.
  await expect.poll(() => renames).toHaveLength(1);
  await question(page).getByRole("button", { name: "Bleiben" }).click();
  await expect(name).toBeFocused();
  await page.keyboard.type("ung");
  await expect(name).toHaveValue("Planung");
  expect(renames).toHaveLength(1);
});
