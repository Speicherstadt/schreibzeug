import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { credentialsFor, signUp } from "./app";

/** Ben Krämer, ein zweites Konto in einem eigenen Browser, angemeldet. */
export const secondPerson = async (
  browser: Browser,
  testInfo: TestInfo,
): Promise<{ page: Page; email: string }> => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signUp(page, { name: "Ben Krämer", email, password: own.password });
  return { page, email };
};

/** Teilt die offene Datei mit Ben oder ändert sein Recht; der Dialog ist danach zu. */
export const shareWith = async (page: Page, email: string, right: "Darf ansehen" | "Darf bearbeiten") => {
  await page.getByRole("banner").getByRole("button", { name: "Teilen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-Mail des Kontos").fill(email);
  await dialog.getByLabel("Recht", { exact: true }).selectOption({ label: right });
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog.locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
  await page.keyboard.press("Escape");
};
