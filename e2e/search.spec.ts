import { expect, test } from "@playwright/test";
import { createDocument, createFolder, openOwnFolder, row } from "./app";

test.describe("search", () => {
  test("finds a file by part of its name, shows its folder and opens it", async ({ page }, testInfo) => {
    const own = await openOwnFolder(page, testInfo);
    await createFolder(page, "Kunden");
    await page.getByRole("link", { name: "Kunden", exact: true }).click();
    await createDocument(page, "Angebot Meyer");
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kunden");

    // "/" reaches the field from anywhere on the page.
    await page.locator("body").press("/");
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    await expect(field).toBeFocused();
    await field.fill("meyer");

    await expect(page).toHaveURL(/\/search\?q=meyer$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Suche nach „meyer“");
    const found = row(page, "Angebot Meyer.docx");
    await expect(found).toContainText(`Meine Dateien / ${own} / Kunden`);

    await page.reload();
    await expect(field).toHaveValue("meyer");
    await found.getByRole("link", { name: "Angebot Meyer.docx" }).click();
    await expect(page).toHaveURL(/\/edit\//);
    await page.goBack();
    await expect(field).toHaveValue("meyer");
    await expect(found).toBeVisible();

    await field.fill("m");
    await expect(page.getByText("Mindestens zwei Zeichen eingeben.")).toBeVisible();
    await field.fill("gibt es nicht 4711");
    await expect(page.getByText("Nichts gefunden.")).toBeVisible();

    // Typing changes the search in place: one step back leads to where the search began.
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kunden");
    await expect(field).toHaveValue("");
  });

  test("opens a folder it found", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Steuer 2026");
    await page.goto(`/search?q=${encodeURIComponent("2026")}`);
    await page.getByRole("link", { name: "Steuer 2026", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Steuer 2026");
  });
});
