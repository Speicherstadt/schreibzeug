import { expect, type Page } from "@playwright/test";
import { credentialsFor, signUp } from "./app";
import { accountRow, choose, makeAdmin } from "./managed-accounts";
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

test("with text at 200 % what worked at an account with a long name leaves its button free", async ({
  page,
}, testInfo) => {
  const name = "Maximiliane-Alexandra von Hohenstein-Wittelsbach (Buchhaltung und Einkauf)";
  await page.setViewportSize({ width: 360, height: 640 });
  await openFiftyAccounts(page, credentialsFor(testInfo).email, { name });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  const email = "x30@example.org";
  await accountRow(page, email).evaluate((row) => row.scrollIntoView({ block: "start" }));
  await act(page, email, "Sperren");
  const message = page.getByRole("status").filter({ hasText: "ist gesperrt" });
  await expect(message).toBeInViewport({ ratio: 1, timeout: 3_000 });
  const button = accountRow(page, email).getByRole("button");
  await expect(button).toBeFocused();
  // Ein Klick auf die Mitte des Knopfs träfe ihn, nicht die Meldung.
  await button.click({ trial: true, timeout: 3_000 });
  expect((await button.boundingBox())?.y).toBeGreaterThan(boxEnd(await message.boundingBox()));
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
  await expect(page.getByRole("status").filter({ hasText: "Link für Konto 49 erstellt." })).toHaveCount(1);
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
