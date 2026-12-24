import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signUp,
  upload,
} from "./app";
import { formulaBar, goTo } from "./sheet";

/** Wer eine Tabelle nur ansieht, liest und kopiert in der Formelleiste, tippt dort aber nichts (#483). */

const openPreise = async (page: Page, testInfo: TestInfo): Promise<string> => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", []);
  return openFileId(page);
};

const share = async (page: Page, email: string, right: "Darf ansehen" | "Darf bearbeiten") => {
  await page.getByRole("banner").getByRole("button", { name: "Teilen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-Mail des Kontos").fill(email);
  await dialog.getByLabel("Recht", { exact: true }).selectOption({ label: right });
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog.locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
  await page.keyboard.press("Escape");
};

const secondPerson = async (browser: Browser, testInfo: TestInfo) => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  await signUp(page, { name: "Ben Krämer", email, password: own.password });
  return { page, email };
};

const typeIntoBar = async (page: Page) => {
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikel");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type("xyz");
};

test("a viewer reads and copies in the formula bar but types nothing, until they may edit", async ({
  page,
  browser,
}, testInfo) => {
  const fileId = await openPreise(page, testInfo);
  const ben = await secondPerson(browser, testInfo);
  await share(page, ben.email, "Darf ansehen");
  await ben.page.goto(`/edit/${fileId}`);
  await expectEditorReady(ben.page, []);
  await typeIntoBar(ben.page);
  await expect(formulaBar(ben.page)).toHaveValue("Artikel");
  await expect(formulaBar(ben.page)).not.toBeEditable();
  await formulaBar(ben.page).selectText();
  await ben.page.keyboard.press("Control+c");
  expect(await ben.page.evaluate(() => navigator.clipboard.readText())).toBe("Artikel");

  await share(page, ben.email, "Darf bearbeiten");
  await ben.page.reload();
  await expectEditorReady(ben.page, []);
  await typeIntoBar(ben.page);
  await ben.page.keyboard.press("Enter");
  await goTo(ben.page, "A1");
  await expect(formulaBar(ben.page)).toHaveValue("Artikelxyz");
  await ben.page.context().close();
});

test("in an older version nothing can be typed into the formula bar", async ({ page }, testInfo) => {
  const fileId = await openPreise(page, testInfo);
  await goTo(page, "F9");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Enter");
  await save(page);
  await page.goto(`/edit/${fileId}?version=1`);
  await expectEditorReady(page, []);
  await typeIntoBar(page);
  await expect(formulaBar(page)).toHaveValue("Artikel");
  await expect(formulaBar(page)).not.toBeEditable();
});
