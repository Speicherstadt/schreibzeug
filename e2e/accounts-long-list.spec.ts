import { expect, type Page } from "@playwright/test";
import { credentialsFor, signUp } from "./app";
import { accountMenu, accountRow, choose, makeAdmin } from "./managed-accounts";
import { test } from "./test";

/** Meldungen unter „Konten“ sind auch bei langer Liste zu sehen, und keine Zeile rutscht dafür weg (#353). */

const LAST = "x49@example.org";

/** Fünfzig Konten; was der Server ändern soll, merkt sich die nachgestellte Liste. `refuses`: er lehnt ab. */
const openFiftyAccounts = async (
  page: Page,
  email: string,
  { refuses = false, name = "Konto" }: { refuses?: boolean; name?: string } = {},
) => {
  await signUp(page, { name: "Ada Admin", email, password: "geheim-genug" });
  makeAdmin(email);
  const own = (await (await page.request.get("/api/admin/accounts")).json()) as { email: string }[];
  const accounts = Array.from({ length: 50 }, (_, at) => ({
    ...own.find((entry) => entry.email === email),
    id: `x${at}`,
    email: `x${at}@example.org`,
    name: `${name} ${at}`,
    role: at === 0 ? "admin" : "user",
    locked: false,
  }));
  await page.route("**/api/admin/accounts", (route) => route.fulfill({ json: accounts }));
  await page.route(/\/api\/admin\/accounts\/x\d+\/(role|lock)$/, (route) => {
    if (refuses) return route.fulfill({ status: 500, json: {} });
    const id = new URL(route.request().url()).pathname.split("/").at(-2);
    Object.assign(accounts.find((entry) => entry.id === id) ?? {}, route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.goto("/settings");
  await expect(accountRow(page, LAST)).toBeVisible();
};

const top = async (page: Page, email: string) =>
  (await accountRow(page, email).boundingBox())?.y ?? Number.NaN;

/** Ob von der Zeile etwas unter der Meldung liegt. */
const isCovered = async (page: Page, email: string, message: ReturnType<Page["getByRole"]>) => {
  const [row, over] = [await accountRow(page, email).boundingBox(), await message.boundingBox()];
  if (!row || !over) throw new Error("Not on the page");
  return row.y < over.y + over.height && over.y < row.y + row.height;
};

const boxEnd = (box: { y: number; height: number } | null) => (box ? box.y + box.height : Number.NaN);

/** Die Aktion im Menü der Zeile, bei „Sperren“ mit der Rückfrage. */
const act = async (page: Page, email: string, action: string) => {
  await choose(page, email, action);
  if (action === "Sperren") await page.getByRole("dialog").getByRole("button", { name: "Sperren" }).click();
};

const DONE = [
  ["Sperren", "ist gesperrt und überall abgemeldet."],
  ["Entsperren", "ist entsperrt."],
  ["Zum Admin machen", "ist jetzt Admin."],
  ["Admin-Rolle entziehen", "ist kein Admin mehr."],
] as const;

/** Stellt die Zeile an diese Stelle unter dem oberen Rand der Liste; die Seite selbst bleibt stehen. */
const putAt = (page: Page, email: string, below: number) =>
  accountRow(page, email).evaluate((row, distance) => {
    const main = row.closest("main");
    main?.scrollBy(0, row.getBoundingClientRect().top - main.getBoundingClientRect().top - distance);
  }, below);

for (const [width, name] of [
  [320, "Maximiliane-Alexandra von Hohenstein-Wittelsbach (Buchhaltung und Einkauf)"],
  [360, "Katharina Zimmermann"],
] as const)
  test(`with text at 200 % what worked leaves the button with the focus free (${width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 640 });
    await openFiftyAccounts(page, credentialsFor(testInfo).email, { name });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    const email = "x30@example.org";
    await putAt(page, email, 0);
    await act(page, email, "Sperren");
    const message = page.getByRole("status").filter({ hasText: "ist gesperrt" });
    await expect(message).toBeVisible();
    const button = accountRow(page, email).getByRole("button");
    await expect(button).toBeFocused();
    await expect
      .poll(async () => ((await button.boundingBox())?.y ?? 0) - boxEnd(await message.boundingBox()))
      .toBeGreaterThanOrEqual(0);
  });

test("a row that the message does not cover stays where it is", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openFiftyAccounts(page, credentialsFor(testInfo).email);
  const email = "x30@example.org";
  await putAt(page, email, 60);
  const before = await top(page, email);
  await act(page, email, "Zum Admin machen");
  const message = page.getByRole("status").filter({ hasText: "ist jetzt Admin." });
  await expect(message).toBeVisible();
  expect(await isCovered(page, email, message)).toBe(false);
  expect(await top(page, email)).toBeCloseTo(before, 0);
});

/** Macht Konto 40 zum Admin; die Antwort kommt erst mit `answer`, dann steht die Meldung da. */
const actSlowly = async (page: Page) => {
  const answer = Promise.withResolvers<void>();
  await page.route("**/api/admin/accounts/x40/role", async (route) => {
    await answer.promise;
    await route.fulfill({ status: 204 });
  });
  await act(page, "x40@example.org", "Zum Admin machen");
  const message = page.getByRole("status").filter({ hasText: "Konto 40 ist jetzt Admin." });
  return { message, answer: answer.resolve };
};

for (const [where, email] of [
  ["up", "x10@example.org"],
  ["down", "x44@example.org"],
] as const)
  test(`who has scrolled ${where} before the message comes stays there`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await openFiftyAccounts(page, credentialsFor(testInfo).email);
    const { message, answer } = await actSlowly(page);
    await putAt(page, email, 100);
    const before = await top(page, email);
    answer();
    await expect(message).toBeInViewport({ ratio: 1 });
    expect(await top(page, email)).toBeCloseTo(before, 0);
  });

for (const key of ["Escape", "Enter", "Space"])
  test(`an open menu stays where it is when the message comes, and its button is free after ${key}`, async ({
    page,
  }, testInfo) => {
    await openFiftyAccounts(page, credentialsFor(testInfo).email);
    const email = "x30@example.org";
    const { message, answer } = await actSlowly(page);
    await putAt(page, email, 0);
    await accountMenu(page, email).click();
    const before = await top(page, email);
    answer();
    await expect(message).toBeVisible();
    await expect(page.getByRole("menu")).toBeVisible();
    expect(await top(page, email)).toBeCloseTo(before, 0);
    await page.keyboard.press(key);
    const button = accountMenu(page, email);
    await expect(button).toBeFocused();
    await expect
      .poll(async () => ((await button.boundingBox())?.y ?? 0) - boxEnd(await message.boundingBox()))
      .toBeGreaterThanOrEqual(0);
  });

test("who scrolls with the keys gets away from the row with the focus", async ({ page }, testInfo) => {
  await openFiftyAccounts(page, credentialsFor(testInfo).email);
  const email = "x30@example.org";
  await putAt(page, email, 100);
  await act(page, email, "Zum Admin machen");
  const message = page.getByRole("status").filter({ hasText: "ist jetzt Admin." });
  await expect(message).toBeVisible();
  await putAt(page, email, -60);
  // 40 px weiter; die Zeile liegt dann zum Teil unter der Meldung und bleibt dort.
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => top(page, email)).toBeCloseTo(-20, 0);
  await expect(message).toBeVisible();
  expect(await isCovered(page, email, message)).toBe(true);
});

test("a failure right after a success takes its message away, and the next success the failure", async ({
  page,
}, testInfo) => {
  await openFiftyAccounts(page, credentialsFor(testInfo).email);
  await page.route("**/api/admin/accounts/x48/role", (route) => route.fulfill({ status: 500, json: {} }));
  const done = page.getByRole("status").filter({ hasText: "Konto 49 ist" });
  const failed = accountRow(page, "x48@example.org").getByRole("alert");
  await act(page, LAST, "Zum Admin machen");
  await expect(done).toHaveText("Konto 49 ist jetzt Admin.");
  await act(page, "x48@example.org", "Zum Admin machen");
  await expect(failed).toBeInViewport({ ratio: 1 });
  // Gleich, nicht erst nach den sechs Sekunden, nach denen sie von selbst geht.
  await expect(done).toHaveCount(0, { timeout: 2_000 });
  await expect(accountMenu(page, "x48@example.org")).toBeFocused();
  await act(page, LAST, "Admin-Rolle entziehen");
  await expect(done).toHaveText("Konto 49 ist kein Admin mehr.");
  await expect(failed).toHaveCount(0);
});

test("that an account is deleted comes only once the dialog is closed, and is in view", async ({
  page,
}, testInfo) => {
  await openFiftyAccounts(page, credentialsFor(testInfo).email);
  await page.route("**/api/admin/accounts/x49/contents", (route) =>
    route.fulfill({ json: { files: 0, withOthers: 0, signatureRequests: 0, openSignatureRequests: 0 } }),
  );
  await page.route("**/api/admin/accounts/x49/delete", (route) => route.fulfill({ status: 204 }));
  // Hinter einem offenen Dialog ist die Zeile für einen Screenreader nicht da.
  await page.evaluate(() => {
    const seen: boolean[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      const isSaid = [...document.querySelectorAll("[role=status]")].some((line) =>
        line.textContent?.includes("ist gelöscht"),
      );
      if (isSaid) seen.push(document.querySelector("dialog:modal") !== null);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await choose(page, LAST, "Konto löschen …");
  await page.getByRole("dialog").getByRole("button", { name: "Konto löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Das Konto von Konto 49 ist gelöscht." }),
  ).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => (window as unknown as { seen: boolean[] }).seen[0])).toBe(false);
});

test("a new reset link far down the list is in view and nothing covers it", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openFiftyAccounts(page, credentialsFor(testInfo).email);
  await page.route("**/api/admin/accounts/*/reset-link", (route) =>
    route.fulfill({
      json: { token: "a".repeat(32), expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
    }),
  );
  await act(page, LAST, "Link zum Zurücksetzen");
  const field = page.getByRole("textbox", { name: "Link zum Zurücksetzen" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  await field.click({ trial: true, timeout: 3_000 });
  const said = page.getByRole("status").filter({ hasText: "Link für Konto 49 erstellt." });
  await expect(said).toHaveCount(1);
  // Nur zu hören (`sr-only`): Zu sehen ist der Link selbst.
  expect((await said.boundingBox())?.height).toBe(1);
});

for (const size of [
  { width: 375, height: 667 },
  { width: 1280, height: 900 },
]) {
  test(`what worked at the last of fifty accounts is in view and moves no row (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openFiftyAccounts(page, credentialsFor(testInfo).email);
    for (const [action, done] of DONE) {
      await accountRow(page, LAST).scrollIntoViewIfNeeded();
      const before = await top(page, LAST);
      await act(page, LAST, action);
      const message = page.getByRole("status").filter({ hasText: `Konto 49 ${done}` });
      await expect(message).toBeInViewport({ ratio: 1, timeout: 3_000 });
      expect(await top(page, LAST), action).toBeCloseTo(before, 0);
      expect(await isCovered(page, LAST, message), action).toBe(false);
      await expect(accountRow(page, LAST).getByRole("button")).toBeFocused();
    }
  });

  test(`what worked covers no row with the focus, wherever the row is (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openFiftyAccounts(page, credentialsFor(testInfo).email);
    // Die erste Zeile, wie die Seite aufgeht, und eine ganz oben am Fensterrand.
    await accountRow(page, "x1@example.org").getByRole("button").scrollIntoViewIfNeeded();
    for (const email of ["x1@example.org", "x30@example.org"]) {
      if (email !== "x1@example.org")
        await accountRow(page, email).evaluate((row) => row.scrollIntoView({ block: "start" }));
      await act(page, email, "Zum Admin machen");
      const message = page.getByRole("status").filter({ hasText: "ist jetzt Admin." });
      await expect(message).toBeInViewport({ ratio: 1, timeout: 3_000 });
      await expect.poll(() => isCovered(page, email, message), email).toBe(false);
      await expect(accountRow(page, email)).toBeInViewport({ ratio: 1 });
    }
  });

  test(`going back with the keyboard leads to no button under the message (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openFiftyAccounts(page, credentialsFor(testInfo).email);
    const email = "x30@example.org";
    await accountRow(page, email).evaluate((row) => row.scrollIntoView({ block: "start" }));
    await act(page, email, "Zum Admin machen");
    const message = page.getByRole("status").filter({ hasText: "ist jetzt Admin." });
    await expect(message).toBeVisible();
    for (const before of ["x29@example.org", "x28@example.org", "x27@example.org"]) {
      await page.keyboard.press("Shift+Tab");
      const button = accountRow(page, before).getByRole("button");
      await expect(button).toBeFocused();
      const [over, focused] = [await message.boundingBox(), await button.boundingBox()];
      expect(focused?.y, before).toBeGreaterThanOrEqual(boxEnd(over));
    }
  });

  test(`what failed at the last of fifty accounts is in view at its row (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openFiftyAccounts(page, credentialsFor(testInfo).email, { refuses: true });
    for (const action of ["Sperren", "Zum Admin machen"]) {
      await act(page, LAST, action);
      const message = accountRow(page, LAST).getByRole("alert");
      await expect(message).toBeInViewport({ ratio: 1, timeout: 3_000 });
      await expect(accountRow(page, LAST).getByRole("button")).toBeInViewport({ ratio: 1 });
    }
  });
}
