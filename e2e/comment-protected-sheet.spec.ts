import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { goTo, protectSheet } from "./sheet";

/** Ein Kommentar auf einem geschützten Blatt. */

const preise = join(import.meta.dirname, "../test-files/preise.xlsx");

test("a comment on a protected sheet, which the engine does not take, stays in its field", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("geschuetzt.xlsx");
  await writeFile(path, protectSheet(await readFile(preise), 'sheet="1" objects="1" scenarios="1"'));
  await upload(page, path, "geschuetzt.xlsx");
  await openDocument(page, "geschuetzt.xlsx", errors);
  await goTo(page, "B2");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
  const field = page.getByRole("textbox", { name: "Kommentar zur Zelle" });
  await field.fill("Preis von 2025?");
  await page.keyboard.press("Control+Enter");

  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(field).toHaveValue("Preis von 2025?");
  await expect(page.getByRole("alert")).toBeVisible();
});

test("a comment on a protected sheet that leaves its objects free is taken", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("geschuetzt.xlsx");
  await writeFile(path, protectSheet(await readFile(preise), 'sheet="1" scenarios="1"'));
  await upload(page, path, "geschuetzt.xlsx");
  await openDocument(page, "geschuetzt.xlsx", errors);
  await goTo(page, "B2");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Preis von 2025?");
  await page.keyboard.press("Control+Enter");

  await expect(page.getByRole("article")).toContainText("Preis von 2025?");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
