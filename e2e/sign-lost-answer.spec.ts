import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  doubleClickWhileBusy,
  openForm,
  openRequests,
  openSignDialog,
  openSignPage,
  REASON,
  refuse,
} from "./signing";

/**
 * Wenn beim Unterschreiben, Ablehnen oder Anfordern keine Antwort kommt oder der Dialog schon zu ist (#296):
 * Was der Server getan haben kann, steht da, und nichts geschieht später von selbst.
 */

const DECLINE_LOST =
  "Der Server ist nicht erreichbar. Ob abgelehnt wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
const SIGN_LOST =
  "Der Server ist nicht erreichbar. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
/** In der Liste steht dabei, was scheiterte: Daneben kann etwas anderes gelungen sein. */
const CANCEL_FAILED = "Vorgang abbrechen: Der Server ist nicht erreichbar.";
const DOWNLOAD_FAILED = "Herunterladen: Der Server ist nicht erreichbar.";
const CREATE_LOST =
  "Der Server ist nicht erreichbar. Ob der Vorgang angelegt wurde, steht in der Liste: Sieh dort nach, bevor du es noch einmal versuchst.";

test("a decline whose answer is lost after the dialog was closed is said on the page", async ({
  page,
}, testInfo) => {
  await openSignPage(page, testInfo);
  const closed = Promise.withResolvers<void>();
  await page.route("**/api/sign/*/decline", async (route) => {
    await route.fetch();
    await closed.promise;
    await route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Ablehnen" });
  const sent = page.waitForRequest("**/api/sign/*/decline");
  await dialog.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await sent;
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  // Sie ist unterwegs, also sagt es die Seite, und unterschreiben geht so lange nicht.
  await expect.soft(page.getByRole("status").filter({ hasText: "Wird gesendet …" })).toBeVisible();
  await expect.soft(page.getByRole("button", { name: "Unterschreiben …" })).toBeDisabled();
  const failed = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/decline"));
  closed.resolve();
  await failed;
  await expect(page.getByRole("alert")).toHaveText(DECLINE_LOST);
});

test("a request whose answer is lost is in the list all the same", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await page.route("**/signature-requests", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    expect((await route.fetch()).status()).toBe(201);
    await route.abort("connectionreset");
  });
  await submit.click();
  // Ein zweiter Versuch legte einen zweiten Vorgang mit eigenen Links an (#363).
  await expect.soft(dialog.getByRole("alert")).toHaveText(CREATE_LOST);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
});

test("a request ended although the answer is lost is not shown as open", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  const status = dialog.getByTestId("signature-request-status");
  await expect(status).toHaveText("Offen");
  await page.route("**/api/signature-requests/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort("connectionreset");
  });
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(status).toHaveText("Abgebrochen");
  // Die Liste weiß es: „nicht erreichbar“ daneben widerspräche ihr, und ein Screenreader hört, was gilt.
  await expect.soft(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByTestId("signature-request-notice")).toHaveText(
    "Vorgang abgebrochen; seine Links gelten nicht mehr.",
  );
});

test("a request that could not be ended is said in the list, not in a form opened meanwhile", async ({
  page,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Offen");
  const opened = Promise.withResolvers<void>();
  await page.route("**/api/signature-requests/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    await opened.promise;
    await route.abort("connectionrefused");
  });
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByLabel("Name von Person 1")).toBeVisible();
  const failed = page.waitForEvent("requestfailed", (request) => request.method() === "DELETE");
  opened.resolve();
  await failed;
  await page.waitForTimeout(500);
  await expect.soft(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(CANCEL_FAILED);
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Offen");
});

/** Füllt ein weiteres Formular für eine Person aus. */
const fillAgain = async (dialog: Locator, name: string) => {
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill(name);
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("dora@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
};

test("the hint after a lost answer belongs to its form, not to the next one", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await page.route(
    "**/signature-requests",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await submit.click();
  await expect(dialog.getByRole("alert")).toHaveText(CREATE_LOST);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await fillAgain(dialog, "Dora Ernst");
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await submit.click();
  // Diesmal ging nichts hinaus.
  await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
});

for (const refused of [false, true])
  test(`a request still on its way leaves the next form alone, ${refused ? "refused" : "created"}`, async ({
    page,
  }, testInfo) => {
    const { dialog, submit } = await openForm(page, testInfo);
    const filled = Promise.withResolvers<void>();
    await page.route("**/signature-requests", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await filled.promise;
      return refused ? refuse(route) : route.continue();
    });
    await submit.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await openRequests(page);
    await fillAgain(dialog, "Dora Ernst");
    await expect.soft(submit).not.toHaveAttribute("aria-disabled", "true");
    const answered = page.waitForResponse((reply) => reply.request().method() === "POST");
    filled.resolve();
    await answered;
    await page.waitForTimeout(500);
    // Die Eingaben bleiben, und was aus dem ersten wurde, steht in der Liste.
    await expect(dialog.getByLabel("Name von Person 1")).toHaveValue("Dora Ernst");
    await expect.soft(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(dialog.getByTestId("signature-request")).toHaveCount(refused ? 0 : 1);
    if (refused) await expect(dialog.getByRole("alert")).toHaveText(REASON);
  });

test("a form prepared after the dialog was closed does not open by itself", async ({ page }, testInfo) => {
  const { dialog } = await openForm(page, testInfo);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  const closed = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route("**/api/nodes/*", async (route) => {
    asked.resolve();
    await closed.promise;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await asked.promise;
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  closed.resolve();
  await page.waitForTimeout(2_000);
  await openRequests(page);
  await expect(dialog.getByRole("button", { name: "Neuer Vorgang …" })).toBeVisible();
});

test("a double click while the page is busy declines once", async ({ page }, testInfo) => {
  await openSignPage(page, testInfo);
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Ablehnen", exact: true });
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/decline")) sent.push(request.url());
  });
  await doubleClickWhileBusy(page, confirm);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Abgelehnt");
  expect(sent.length).toBe(1);
});

test("after a lost answer, what the server then says is shown", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route(
    "**/api/sign/*/sign",
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText(SIGN_LOST);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText("Dieser Link zum Unterschreiben gilt nicht (mehr).");
});

test("without a network a download says so, and nothing is downloaded later", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Offen");
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await dialog.getByRole("button", { name: "Bisherigen Stand herunterladen" }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText(DOWNLOAD_FAILED);
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await page.context().setOffline(false);
  await page.waitForTimeout(2_000);
  expect(downloads).toEqual([]);
});

test("what the server itself refuses is no lost answer, whatever its status", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: { kind: "internal", code: "internal", message: "Interner Fehler." } }),
    }),
  );
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText("Interner Fehler.");
});

/** Der Server ist weg, ohne dass der Browser es merkt (kein `offline`); gibt zurück, womit er wiederkommt. */
const loseServer = async (page: Page) => {
  await page.route("**/signature-requests**", (route) => route.abort("connectionrefused"));
  await page.route("**/api/signature-requests/**", (route) => route.abort("connectionrefused"));
  return () => page.unrouteAll();
};

/** So lange versucht die Liste nach einem Fehler, neu zu laden, bevor auch sie scheitert (TanStack Query: drei weitere Versuche, 7 s). */
const LIST_GIVES_UP_MS = 12_000;

test("a list that could not load after a failure leaves no message on the next form", async ({
  page,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
  const back = await loseServer(page);
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(CANCEL_FAILED);
  await page.waitForTimeout(LIST_GIVES_UP_MS);
  await back();
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByLabel("Name von Person 1")).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

for (const next of ["Neuer Vorgang …", "Bisherigen Stand herunterladen"])
  test(`once the server is back, „${next}“ also clears the failure of the list`, async ({
    page,
  }, testInfo) => {
    const { dialog, submit } = await openForm(page, testInfo);
    await submit.click();
    await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
    const back = await loseServer(page);
    await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
    await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(CANCEL_FAILED);
    await page.waitForTimeout(LIST_GIVES_UP_MS);
    await back();
    await dialog.getByRole("button", { name: next }).click();
    // Zurück in die Liste: Das Formular selbst zeigt ihren Fehler nicht.
    if (next === "Neuer Vorgang …")
      await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Bisherigen Stand herunterladen" })).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

test("a second try that fails says so again, although the list could not load either", async ({
  page,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
  await loseServer(page);
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText(CANCEL_FAILED);
  await page.waitForTimeout(LIST_GIVES_UP_MS);
  // Nur eine neu eingehängte Meldung sagt ein Screenreader noch einmal an (WCAG 4.1.3).
  await alert.evaluate((element) => element.setAttribute("data-before", ""));
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(dialog.locator("[role=alert]:not([data-before])")).toHaveText(CANCEL_FAILED);
});

test("a download under way keeps its label when a request is ended", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
  const held = Promise.withResolvers<void>();
  await page.route("**/api/signature-requests/*/content", async (route) => {
    await held.promise;
    await route.continue();
  });
  const idle = dialog.getByRole("button", { name: "Bisherigen Stand herunterladen" });
  await idle.click();
  await expect(idle).toHaveCount(0);
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Abgebrochen");
  await expect(idle).toHaveCount(0);
  held.resolve();
  await expect(idle).toBeVisible();
});

test("without an answer to a decline, closed on its way, the page says where one stands", async ({
  page,
}, testInfo) => {
  await openSignPage(page, testInfo);
  await page.route("**/api/sign/*/decline", () => {});
  await page.clock.install();
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Ablehnen" });
  await dialog.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  await page.clock.fastForward(31_000);
  await expect(page.getByRole("status").filter({ hasText: "Noch keine Antwort." })).toHaveText(
    "Noch keine Antwort. Ob abgelehnt wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.",
  );
});
