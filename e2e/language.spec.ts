import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { credentialsFor, expectEditorReady, openOwnFolder, row, signUp } from "./app";
import { test } from "./test";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/** A page whose browser asks for English (the other specs run in a German one). */
const englishPage = async (browser: import("@playwright/test").Browser): Promise<Page> => {
  const context = await browser.newContext({ locale: "en-US" });
  return context.newPage();
};

test.describe("language", () => {
  test("follows an English browser", async ({ browser }, testInfo) => {
    const page = await englishPage(browser);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "New folder" })).toBeVisible();
    await page.context().close();
  });

  test("is switched in the settings and stays for the next page", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await page.getByRole("link", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New folder" })).toBeVisible();

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("combobox", { name: "Language" }).selectOption("de");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
  });

  test("opens a document with English menus", async ({ browser }, testInfo) => {
    const page = await englishPage(browser);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "Document" }).click();
    await page.getByLabel("Document name").fill("Letter");
    await page.getByRole("button", { name: "Create and open", exact: true }).click();
    await expectEditorReady(page, errors);

    const menubar = page.getByRole("menubar");
    await expect(menubar.getByRole("menuitem", { name: "Edit", exact: true })).toBeVisible();
    await menubar.getByRole("menuitem", { name: "Insert", exact: true }).click();
    await expect(
      page.getByRole("menu", { name: "Insert" }).getByRole("menuitem", { name: "Comment" }),
    ).toBeVisible();
    await page.context().close();
  });

  test("says the server's errors in English and names a copy in English", async ({ browser }, testInfo) => {
    const page = await englishPage(browser);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");

    await page.getByTestId("upload-input").setInputFiles(helloDocx);
    await expect(row(page, "hello.docx")).toBeVisible();
    await page.getByTestId("upload-input").setInputFiles(helloDocx);
    await expect(page.getByRole("alert")).toContainText(
      "hello.docx: There is already something with this name in this folder.",
    );

    for (const name of ["Old", "Taken"]) {
      await page.getByRole("button", { name: "New folder" }).click();
      await page.getByLabel("Folder name").fill(name);
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(row(page, name)).toBeVisible();
    }
    await row(page, "Old").getByRole("button", { name: "Actions for Old", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page.getByLabel("New name").fill("Taken");
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      "There is already something with this name in this folder.",
    );
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await page.getByRole("button", { name: "Share Old", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Account email").fill("nobody@example.org");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("No account with this email address.");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await row(page, "hello.docx")
      .getByRole("button", { name: "Actions for hello.docx", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Make a copy", exact: true }).click();
    await expect(row(page, "hello (Copy).docx")).toBeVisible();
    await page.context().close();
  });
});
