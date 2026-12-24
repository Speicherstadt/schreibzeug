import { type Browser, expect, type Page, test } from "@playwright/test";
import { credentialsFor, row, signUp } from "./app";
import { violations } from "./axe";
import { accountMenu, accountRow, accountsSection, choose, makeAdmin } from "./managed-accounts";

/**
 * Ein Konto löschen (#153, docs/accounts.md „Deleting an account“): Der Dialog nennt vorher, was
 * dazugehört, und bietet das Übertragen zuerst an.
 */

/** Eine zweite Person in einem eigenen Browser, mit einer Datei je Name. */
const otherPerson = async (browser: Browser, email: string, name: string, files: string[]) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signUp(page, { name, email, password: "geheim-genug" });
  for (const file of files) {
    const reply = await page.request.post("/api/files", {
      multipart: { file: { name: file, mimeType: "text/plain", buffer: Buffer.from(`Inhalt ${file}`) } },
    });
    expect(reply.ok(), await reply.text()).toBe(true);
  }
  return { context, page };
};

const askToDelete = (page: Page, email: string) => choose(page, email, "Konto löschen …");

test("an admin deletes an account and transfers its files", async ({ page, browser }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Angebot.txt", "Notiz.txt"]);

  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("Dateien: 2");
  await expect(dialog.getByRole("status")).toContainText("Unterschriften-Vorgänge: 0");
  expect(await violations(page), "dialog to delete an account").toEqual([]);

  // Übertragen steht zuerst und ist vorgewählt; an wen, muss der Admin sagen.
  await expect(dialog.getByRole("radio").first()).toBeChecked();
  await expect(dialog.getByRole("radio").first()).toHaveAccessibleName("An ein anderes Konto übertragen");
  const confirm = dialog.getByRole("button", { name: "Übertragen und löschen" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await expect(accountMenu(page, benEmail)).toBeFocused();
  await expect(accountRow(page, benEmail)).toBeVisible();

  await askToDelete(page, benEmail);
  await dialog
    .getByRole("combobox", { name: "Neuer Eigentümer der Dateien" })
    .selectOption({ label: `${admin.name} (${admin.email})` });
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await expect(
    accountsSection(page).getByRole("status").filter({ hasText: "Das Konto von Ben Kurz ist gelöscht." }),
  ).toBeVisible();
  // Die Zeile mit dem Menü ist weg: Der Fokus bleibt bei den Konten, nicht an der Seite.
  await expect(accountsSection(page)).toBeFocused();

  await page.goto("/");
  await row(page, "Dateien von Ben Kurz").getByRole("link").click();
  await expect(row(page, "Angebot.txt")).toBeVisible();
  await expect(row(page, "Notiz.txt")).toBeVisible();
  await ben.page.goto("/recent");
  await expect(ben.page).toHaveURL(/\/login/);
  await ben.context.close();
});

test("deleting the files too counts them again when there are more by then", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);

  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await expect(dialog.getByRole("status")).toContainText("Dateien: 1");
  const more = await ben.page.request.post("/api/files", {
    multipart: { file: { name: "Zwei.txt", mimeType: "text/plain", buffer: Buffer.from("zwei") } },
  });
  expect(more.ok()).toBe(true);

  const confirm = dialog.getByRole("button", { name: "Alles löschen" });
  await confirm.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Das Konto hat inzwischen andere Dateien");
  await expect(dialog.getByRole("status")).toContainText("Dateien: 2");
  // Wer mit der Tastatur bestätigt hat, steht weiter auf dem Knopf.
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await ben.context.close();
});

test("a failure still shows when the dialog was closed before the answer", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/admin/accounts/*/delete", async (route) => {
    await answered.promise;
    await route.fulfill({ status: 500, json: { error: { kind: "internal", message: "kaputt" } } });
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  answered.resolve();
  await expect(accountsSection(page).getByRole("alert")).toHaveText("kaputt");
  await expect(accountRow(page, benEmail)).toBeVisible();
});

test("a double click deletes once and reports no error", async ({ page, browser }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  const answers: number[] = [];
  page.on("response", (reply) => {
    if (/\/api\/admin\/accounts\/[^/]+\/delete$/.test(reply.url())) answers.push(reply.status());
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).dblclick();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  // Ein zweiter Aufruf fände das Konto nicht mehr und meldete das als Fehler, obwohl es gelöscht ist.
  await expect.soft(accountsSection(page).getByRole("alert")).toHaveCount(0);
  expect(answers).toEqual([200]);
});

test("an admin deletes their own account and lands on the sign-in page", async ({ page }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  await page.goto("/settings");
  await askToDelete(page, admin.email);
  const dialog = page.getByRole("dialog", { name: `Konto von ${admin.name} löschen?` });
  await expect(dialog).toContainText("Das ist dein eigenes Konto");
  // Ohne Dateien gibt es nichts zu wählen.
  await expect(dialog.getByRole("status")).toContainText("Dateien: 0");
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Konto löschen" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("E-Mail").fill(admin.email);
  await page.getByLabel("Passwort").fill(admin.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });

  test("the dialog fits and takes a finger", async ({ page, browser }, testInfo) => {
    const admin = credentialsFor(testInfo);
    await signUp(page, admin);
    makeAdmin(admin.email);
    const benEmail = `ben-${admin.email}`;
    const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
    await ben.context.close();
    await page.goto("/settings");
    await askToDelete(page, benEmail);
    const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
    const targets = [
      dialog.getByRole("combobox"),
      dialog.getByText("Endgültig löschen", { exact: true }),
      dialog.getByRole("button", { name: "Abbrechen" }),
      dialog.getByRole("button", { name: "Übertragen und löschen" }),
    ];
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
    }
  });
});
