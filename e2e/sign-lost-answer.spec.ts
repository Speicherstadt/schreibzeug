import { expect, test } from "@playwright/test";
import { doubleClickWhileBusy, openForm, openRequests, openSignDialog, openSignPage } from "./signing";

/**
 * Wenn beim Unterschreiben, Ablehnen oder Anfordern keine Antwort kommt oder der Dialog schon zu ist (#296):
 * Was der Server getan haben kann, steht da, und nichts geschieht später von selbst.
 */

const DECLINE_LOST =
  "Der Server ist nicht erreichbar. Ob abgelehnt wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
const SIGN_LOST =
  "Der Server ist nicht erreichbar. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";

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
  await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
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
  await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await expect(status).toHaveText("Abgebrochen");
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
  await expect.soft(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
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
