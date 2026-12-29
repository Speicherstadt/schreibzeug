import { type Browser, expect, type Locator, type Page, type Route } from "@playwright/test";
import { credentialsFor, expectQuestion, goOffline, goOnline, row, signUp } from "./app";
import { violations } from "./axe";
import { runSql } from "./database";
import { accountMenu, accountRow, accountsSection, choose, makeAdmin } from "./managed-accounts";
import { test } from "./test";

/**
 * Ein Konto löschen (#153, docs/internals/accounts-internals.md „Deleting an account“): Der Dialog nennt vorher, was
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

/** Löscht ein Konto ohne Dateien am Dialog vorbei, wie ein anderer Admin, während er hier offen ist. */
const deleteElsewhere = async (page: Page, email: string) => {
  const list: Array<{ id: string; email: string }> = await (
    await page.request.get("/api/admin/accounts")
  ).json();
  const url = `/api/admin/accounts/${list.find((entry) => entry.email === email)?.id}`;
  const seen = await (await page.request.get(`${url}/contents`)).json();
  const reply = await page.request.post(`${url}/delete`, { data: { files: { action: "delete", seen } } });
  expect(reply.ok(), await reply.text()).toBe(true);
};

test("the dialog says which of two accounts with the same name it deletes", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  const twin = await otherPerson(browser, `zwei-${admin.email}`, "Ben Kurz", []);
  await twin.context.close();

  await page.goto("/settings");
  await askToDelete(page, benEmail);
  await expectQuestion(
    page.getByRole("dialog"),
    `Die Person (${benEmail}) ist sofort überall abgemeldet, ihre Zugangsschlüssel und die Freigaben an sie entfallen. Das lässt sich nicht rückgängig machen.`,
  );
});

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
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 2");
  await expect(dialog.getByRole("status").first()).toContainText("Unterschriften-Vorgänge: 0");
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

test("while it deletes, the dialog says so and does not offer to cancel", async ({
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
    await route.continue();
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Das Konto wird gelöscht …" })).toBeVisible();
  // Aufhalten lässt es sich nicht mehr: Der Knopf schließt nur noch.
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(dialog).toBeHidden();
  answered.resolve();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await expect(accountsSection(page).getByRole("alert")).toHaveCount(0);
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
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 1");
  const more = await ben.page.request.post("/api/files", {
    multipart: { file: { name: "Zwei.txt", mimeType: "text/plain", buffer: Buffer.from("zwei") } },
  });
  expect(more.ok()).toBe(true);

  const confirm = dialog.getByRole("button", { name: "Alles löschen" });
  await confirm.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Das Konto hat inzwischen andere Dateien");
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 2");
  // Wer mit der Tastatur bestätigt hat, steht weiter auf dem Knopf.
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await ben.context.close();
});

test("whoever went on elsewhere keeps the focus when the account is gone", async ({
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
    await route.continue();
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const search = page.getByRole("searchbox");
  await search.click();
  await page.keyboard.type("Rech");
  answered.resolve();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await page.keyboard.type("nung");
  await expect(search).toHaveValue("Rechnung");
});

/** Der zweite Klick kommt erst, wenn der Server schon abgelehnt und der Dialog neu gezählt hat. */
const twice = [
  {
    how: "a double click",
    press: async (page: Page, confirm: Locator, counted: () => Promise<void>) => {
      const box = await confirm.boundingBox();
      if (!box) throw new Error("The button is not there");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down({ clickCount: 1 });
      await page.mouse.up({ clickCount: 1 });
      await counted();
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
    },
  },
  {
    how: "holding Enter",
    press: async (page: Page, confirm: Locator, counted: () => Promise<void>) => {
      await confirm.focus();
      await page.keyboard.down("Enter");
      await counted();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    },
  },
];
for (const { how, press } of twice)
  test(`${how} does not confirm numbers nobody has read`, async ({ page, browser }, testInfo) => {
    const admin = credentialsFor(testInfo);
    await signUp(page, admin);
    makeAdmin(admin.email);
    const benEmail = `ben-${admin.email}`;
    const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
    // So niedrig, dass der Dialog das Fenster füllt: Der Knopf steht unten fest und rückt mit der Meldung nicht weg.
    await page.setViewportSize({ width: 360, height: 480 });
    await page.goto("/settings");
    await askToDelete(page, benEmail);
    const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
    await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
    const more = await ben.page.request.post("/api/files", {
      multipart: { file: { name: "Zwei.txt", mimeType: "text/plain", buffer: Buffer.from("zwei") } },
    });
    expect(more.ok()).toBe(true);
    const answers: number[] = [];
    page.on("response", (reply) => {
      if (/\/api\/admin\/accounts\/[^/]+\/delete$/.test(reply.url())) answers.push(reply.status());
    });

    const confirm = dialog.getByRole("button", { name: "Alles löschen" });
    await press(page, confirm, async () => {
      await expect(dialog.getByRole("status").first()).toContainText("Dateien: 2");
      await expect(confirm).toBeEnabled();
    });
    await page.waitForLoadState("networkidle");
    expect(answers).toEqual([409]);
    await expect(accountRow(page, benEmail)).toHaveCount(1);
    // Ein neuer, eigener Klick bestätigt die neuen Zahlen.
    await confirm.click();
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

/** Ob gelöscht wurde, weiß ohne Antwort niemand; „nicht gelöscht“ wäre womöglich falsch. */
const noAnswer = (email: string) =>
  `Keine Antwort vom Server. Ob das Konto von Ben Kurz (${email}) gelöscht ist, zeigt sich nach dem Neuladen der Seite.`;

test("without a network deleting fails at once, and nothing goes out later on its own", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await goOffline(page);
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText(noAnswer(benEmail));
  await expect.soft(dialog.getByRole("status").filter({ hasText: "Das Konto wird gelöscht" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") sent.push(request.url());
  });
  // Mit dem Netz lädt die Liste neu; eine zurückgehaltene Anfrage ginge im selben Moment hinaus.
  const reloaded = page.waitForResponse(/\/api\/admin\/accounts$/);
  await goOnline(page);
  await reloaded;
  // Dass nichts mehr kommt, zeigt nur Warten.
  await page.waitForTimeout(1500);
  expect(sent).toEqual([]);
  await page.reload();
  await expect(accountRow(page, benEmail)).toBeVisible();
});

/** Der Server löscht, aber seine Antwort kommt nicht an. */
const lostAnswers = [
  { how: "the connection breaks", answer: (route: Route) => route.abort("connectionreset") },
  {
    how: "a proxy answers 504 in the server's place",
    answer: (route: Route) => route.fulfill({ status: 504, contentType: "text/html", body: "<h1>504</h1>" }),
  },
];
for (const { how, answer } of lostAnswers)
  test(`when ${how}, nothing claims that the account is still there`, async ({ page, browser }, testInfo) => {
    const admin = credentialsFor(testInfo);
    await signUp(page, admin);
    makeAdmin(admin.email);
    const benEmail = `ben-${admin.email}`;
    const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
    await ben.context.close();
    await page.route("**/api/admin/accounts/*/delete", async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await answer(route);
    });
    await page.goto("/settings");
    await askToDelete(page, benEmail);
    const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
    await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
    await dialog.getByRole("button", { name: "Alles löschen" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(noAnswer(benEmail));
    // Die Liste hat neu geladen und zeigt, dass es geschehen ist.
    await expect(accountRow(page, benEmail)).toHaveCount(0);
  });

test("of two accounts with the same name, the page says which one may still be there", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const twinEmail = `zwei-${admin.email}`;
  for (const email of [benEmail, twinEmail]) {
    const person = await otherPerson(browser, email, "Ben Kurz", []);
    await person.context.close();
  }
  await page.goto("/settings");
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  const confirm = dialog.getByRole("button", { name: "Konto löschen" });
  const done = accountsSection(page).getByText("Das Konto von Ben Kurz ist gelöscht.");
  await askToDelete(page, twinEmail);
  await confirm.click();
  await expect(done).toBeVisible();

  const answered = Promise.withResolvers<void>();
  await page.route("**/api/admin/accounts/*/delete", async (route) => {
    await answered.promise;
    await route.abort("connectionreset");
  });
  await askToDelete(page, benEmail);
  await confirm.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  answered.resolve();
  await expect.soft(accountsSection(page).getByRole("alert")).toHaveText(noAnswer(benEmail));
  // Die Meldung über das andere Konto stünde sonst daneben und widerspräche ihr scheinbar.
  await expect.soft(done).toHaveCount(0);
});

test("a failure read in the dialog does not come back on the page after cancelling", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  await page.route("**/api/admin/accounts/*/delete", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "kaputt" } } }),
  );
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("kaputt");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(accountMenu(page, benEmail)).toBeFocused();
  await expect(accountsSection(page).getByRole("alert")).toHaveCount(0);
});

test("an admin deletes their own account and lands on the sign-in page", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  // Der letzte Admin ließe sich nicht löschen, auch wenn dieser Test allein läuft.
  const otherEmail = `ben-${admin.email}`;
  const other = await otherPerson(browser, otherEmail, "Ben Kurz", []);
  await other.context.close();
  makeAdmin(otherEmail);
  await page.goto("/settings");
  await askToDelete(page, admin.email);
  const dialog = page.getByRole("dialog", { name: `Konto von ${admin.name} löschen?` });
  await expect(dialog).toContainText("Das ist dein eigenes Konto");
  // Ohne Dateien gibt es nichts zu wählen.
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 0");
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Konto löschen" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("E-Mail").fill(admin.email);
  await page.getByLabel("Passwort").fill(admin.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("a new owner who was locked meanwhile is no longer offered, and nobody else shows as chosen", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  const caraEmail = `cara-${admin.email}`;
  const cara = await otherPerson(browser, caraEmail, "Cara Lang", []);
  await cara.context.close();
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  const recipient = dialog.getByRole("combobox", { name: "Neuer Eigentümer der Dateien" });
  await recipient.selectOption({ label: `Cara Lang (${caraEmail})` });
  runSql([
    {
      sql: `insert into account_status (user_id, locked_at) select id, 1 from user where email = ?
            on conflict (user_id) do update set locked_at = 1`,
      params: [caraEmail],
    },
  ]);
  const confirm = dialog.getByRole("button", { name: "Übertragen und löschen" });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("An dieses Konto lassen sich die Dateien nicht");
  await expect(dialog.getByRole("option", { name: caraEmail })).toHaveCount(0);
  await expect(recipient).toHaveValue("");
  await expect(confirm).toBeDisabled();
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

  test("with text at 200 % the buttons neither overlap nor leave the dialog", async ({
    page,
    browser,
  }, testInfo) => {
    const admin = credentialsFor(testInfo);
    await signUp(page, admin);
    makeAdmin(admin.email);
    const benEmail = `ben-${admin.email}`;
    const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
    await ben.context.close();
    await page.goto("/settings");
    await askToDelete(page, benEmail);
    const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
    await expect(dialog.getByRole("button", { name: "Übertragen und löschen" })).toBeVisible();
    await page.addStyleTag({ content: "html { font-size: 200% }" });
    // Die Beschriftung selbst, nicht nur der Kasten des Knopfes: Sie kann über ihn hinausragen.
    const { cancel, confirm, inner } = await dialog.evaluate((element) => {
      const textOf = (label: string) => {
        const range = document.createRange();
        const button = [...element.querySelectorAll("button")].find((each) => each.textContent === label);
        if (!button) throw new Error(`Kein Knopf „${label}“.`);
        range.selectNodeContents(button);
        const [text, box] = [range.getBoundingClientRect(), button.getBoundingClientRect()];
        return {
          left: Math.min(text.left, box.left),
          right: Math.max(text.right, box.right),
          top: Math.min(text.top, box.top),
          bottom: Math.max(text.bottom, box.bottom),
        };
      };
      const box = element.getBoundingClientRect();
      return {
        cancel: textOf("Abbrechen"),
        confirm: textOf("Übertragen und löschen"),
        inner: { left: box.left, right: box.right },
      };
    });
    const apart =
      cancel.right <= confirm.left || cancel.bottom <= confirm.top || confirm.bottom <= cancel.top;
    expect(apart, JSON.stringify({ cancel, confirm })).toBe(true);
    for (const button of [cancel, confirm]) {
      expect(button.left).toBeGreaterThanOrEqual(inner.left);
      expect(button.right).toBeLessThanOrEqual(inner.right);
    }
  });
});

test("in a narrow window with text at 200 % the label stays inside the button, and nothing scrolls sideways", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  const confirm = dialog.getByRole("button", { name: "Übertragen und löschen" });
  await expect(confirm).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    const beyond = await confirm.evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const [text, box] = [range.getBoundingClientRect(), button.getBoundingClientRect()];
      return Math.max(box.top - text.top, text.bottom - box.bottom);
    });
    expect.soft(beyond, `Beschriftung, ${width} px`).toBeLessThanOrEqual(0);
    const sideways = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect.soft(sideways, `waagerecht, ${width} px`).toBe(0);
  }
});

test("deleting for good says that versions, shares and links go too", async ({ page, browser }, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  await expect(page.getByRole("radio", { name: "Endgültig löschen" })).toHaveAccessibleDescription(
    /Versionen, Freigaben und Links/,
  );
});

test("the focus stays with the accounts when another admin has deleted the account meanwhile", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", []);
  await ben.context.close();
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 0");
  await deleteElsewhere(page, benEmail);
  await dialog.getByRole("button", { name: "Konto löschen" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Dieses Konto gibt es nicht.");
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await expect(accountsSection(page)).toBeFocused();
});

test("the focus stays with the accounts when that comes out only after closing the dialog", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", []);
  await ben.context.close();
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/admin/accounts/*/delete", async (route) => {
    await answered.promise;
    await route.continue();
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await expect(dialog.getByRole("status").first()).toContainText("Dateien: 0");
  await deleteElsewhere(page, benEmail);
  await dialog.getByRole("button", { name: "Konto löschen" }).click();
  await page.keyboard.press("Escape");
  await expect(accountMenu(page, benEmail)).toBeFocused();
  answered.resolve();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await expect(accountsSection(page)).toBeFocused();
});

test("a refusal shows at once, not only after the files are counted again", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const benEmail = `ben-${admin.email}`;
  const ben = await otherPerson(browser, benEmail, "Ben Kurz", ["Eins.txt"]);
  await ben.context.close();
  await page.route("**/api/admin/accounts/*/delete", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "kaputt" } } }),
  );
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  const counted = Promise.withResolvers<void>();
  await page.route("**/api/admin/accounts/*/contents", async (route) => {
    await counted.promise;
    await route.continue();
  });
  const confirm = dialog.getByRole("button", { name: "Alles löschen" });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText("kaputt");
  await expect(dialog.getByText("Das Konto wird gelöscht …")).toHaveCount(0);
  // Bestätigen geht erst wieder mit den neuen Zahlen.
  await expect(confirm).toBeDisabled();
  counted.resolve();
  await expect(confirm).toBeEnabled();
});

test("the own account counts as being deleted until the sign-in page is there", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  // Der letzte Admin ließe sich nicht löschen, auch wenn dieser Test allein läuft.
  const otherEmail = `ben-${admin.email}`;
  const other = await otherPerson(browser, otherEmail, "Ben Kurz", []);
  await other.context.close();
  makeAdmin(otherEmail);
  const signingOut = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/auth/sign-out", async (route) => {
    signingOut.resolve();
    await answered.promise;
    await route.continue();
  });
  await page.goto("/settings");
  await askToDelete(page, admin.email);
  const dialog = page.getByRole("dialog", { name: `Konto von ${admin.name} löschen?` });
  const confirm = dialog.getByRole("button", { name: "Konto löschen" });
  await confirm.click();
  await signingOut.promise;
  // Das Konto ist schon weg: Es gibt nichts mehr abzubrechen und nichts noch einmal zu löschen.
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  answered.resolve();
  await expect(page).toHaveURL(/\/login/);
});

test("whoever comes back to the page meanwhile sees that an account is still being deleted", async ({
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
    await route.continue();
  });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await page.getByRole("link", { name: "Zuletzt" }).first().click();
  await expect(accountsSection(page)).toHaveCount(0);
  await page.goBack();
  await accountMenu(page, benEmail).click();
  await expect(page.getByRole("menuitem", { name: "Konto löschen …" })).toBeDisabled();
  answered.resolve();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
});

test("whoever clicked elsewhere on the page is not pulled back to the accounts", async ({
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
    await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/settings");
  await askToDelete(page, benEmail);
  const dialog = page.getByRole("dialog", { name: "Konto von Ben Kurz löschen?" });
  await dialog.getByRole("radio", { name: "Endgültig löschen" }).check();
  await dialog.getByRole("button", { name: "Alles löschen" }).click();
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(accountMenu(page, benEmail)).toBeFocused();
  // Nach oben, und dort auf eine Überschrift: Der Fokus liegt danach an der Seite, mit Absicht.
  const title = page.getByRole("heading", { name: "Einstellungen" });
  await title.click();
  await expect(accountMenu(page, benEmail)).not.toBeFocused();
  await expect(title).toBeInViewport();
  answered.resolve();
  await expect(accountRow(page, benEmail)).toHaveCount(0);
  await expect.soft(accountsSection(page)).not.toBeFocused();
  await expect(title).toBeInViewport();
});

test("after deleting the own account nothing is loaded any more without a session", async ({
  page,
  browser,
}, testInfo) => {
  const admin = credentialsFor(testInfo);
  await signUp(page, admin);
  makeAdmin(admin.email);
  const otherEmail = `ben-${admin.email}`;
  const other = await otherPerson(browser, otherEmail, "Ben Kurz", []);
  await other.context.close();
  makeAdmin(otherEmail);
  await page.goto("/settings");
  await askToDelete(page, admin.email);
  const refused: string[] = [];
  page.on("response", (reply) => {
    if (reply.status() === 401) refused.push(new URL(reply.url()).pathname);
  });
  await page
    .getByRole("dialog", { name: `Konto von ${admin.name} löschen?` })
    .getByRole("button", { name: "Konto löschen" })
    .click();
  await expect(page.getByLabel("E-Mail")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect.soft(refused).toEqual([]);
  // Wie nach dem Abmelden: Eine abgelehnte Anfrage schickte mit „redirect“ noch einmal hierher.
  expect(new URL(page.url()).search).toBe("");
});
