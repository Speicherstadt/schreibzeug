import { expect, test } from "@playwright/test";
import { collectErrors, credentialsFor, denyClipboard, openOwnFolder, signUp } from "./app";

/*
 * The copy button (#189, ui/copy-button.tsx) in the share dialog and in the settings: every one
 * has a name of its own, and success and failure are said by a live region next to the button.
 * The signature list has its own check in sign-request-focus.spec.ts. Chromium refuses a write
 * without the permission only in some states, so the failure is made by replacing `writeText`
 * with a rejection (`denyClipboard`), which is what a page sees either way.
 */

const FAILED = "Kopieren ging nicht. Markiere den Text und kopiere ihn selbst.";

test("every invite link has a copy button of its own, which says that it copied or that it failed", async ({
  page,
}, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = collectErrors(page);
  const folder = await openOwnFolder(page, testInfo);
  await page.getByRole("link", { name: "Meine Dateien" }).first().click();
  await page.getByRole("button", { name: `${folder} teilen` }).click();
  const dialog = page.getByRole("dialog");
  // Two links with the same right and the same day: only the number tells them apart.
  const create = dialog.getByRole("button", { name: "Link erstellen" });
  await create.click();
  await expect(dialog.locator("li[data-invite]")).toHaveCount(1);
  await create.click();
  await expect(dialog.locator("li[data-invite]")).toHaveCount(2);

  const first = dialog.getByRole("button", { name: /^Link 1 kopieren \(Ansehen · gilt bis / });
  const second = dialog.getByRole("button", { name: /^Link 2 kopieren \(Ansehen · gilt bis / });
  await expect(first).toHaveCount(1);
  await expect(second).toHaveCount(1);

  // Every button copies the link of its own row, and says which one.
  await second.click();
  await expect(dialog.getByText("Link 2 kopiert.")).toHaveCount(1);
  const link = await dialog.locator("li[data-invite]").nth(1).getByRole("textbox").inputValue();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await expect(second).toBeFocused();

  await denyClipboard(page);
  await first.click();
  await expect(dialog.getByRole("status").filter({ hasText: FAILED })).toHaveCount(1);
  await expect(first).toBeFocused();
  expect(errors).toEqual([]);
});

test("the token and the command say that they were copied, or that copying failed", async ({
  page,
}, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/settings");
  await page.getByRole("button", { name: "Schlüssel anlegen" }).click();
  const token = await page.getByRole("textbox", { name: "Zugangsschlüssel", exact: true }).inputValue();
  const copyToken = page.getByRole("button", { name: "Zugangsschlüssel kopieren" });
  const copyCommand = page.getByRole("button", { name: "Befehl für Claude Code kopieren" });

  await copyToken.click();
  await expect(page.getByText("Kopiert.", { exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
  // The announcement names no token.
  await expect(page.getByText(token)).toHaveCount(0);
  await expect(copyToken).toBeFocused();

  await denyClipboard(page);
  await copyCommand.click();
  await expect(page.getByText(FAILED, { exact: true })).toHaveCount(1);
  await expect(copyCommand).toBeFocused();
  expect(errors).toEqual([]);
});

test("the failure of one copy button leaves the next one in sight", async ({ page }, testInfo) => {
  // WCAG 2.4.11 (Focus Not Obscured): the button the focus goes to must not lie under the message.
  const folder = await openOwnFolder(page, testInfo);
  await page.getByRole("link", { name: "Meine Dateien" }).first().click();
  await page.getByRole("button", { name: `${folder} teilen` }).click();
  const dialog = page.getByRole("dialog");
  const create = dialog.getByRole("button", { name: "Link erstellen" });
  await create.click();
  await expect(dialog.locator("li[data-invite]")).toHaveCount(1);
  await create.click();
  await expect(dialog.locator("li[data-invite]")).toHaveCount(2);

  await denyClipboard(page);
  await dialog.getByRole("button", { name: /^Link 1 kopieren/ }).click();
  await expect(dialog.locator("span[role=status]").filter({ hasText: FAILED })).toBeVisible();
  const second = dialog.getByRole("button", { name: /^Link 2 kopieren/ });
  await second.focus();
  const hidden = await second.evaluate((button) => {
    const own = button.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("span[role=status]")]
      .filter((region) => region.textContent && getComputedStyle(region).position === "absolute")
      .some((region) => {
        const box = region.getBoundingClientRect();
        return (
          box.left <= own.left && box.right >= own.right && box.top <= own.top && box.bottom >= own.bottom
        );
      });
  });
  expect(hidden, "the focused copy button of link 2 lies wholly under the failure of link 1").toBe(false);
});
