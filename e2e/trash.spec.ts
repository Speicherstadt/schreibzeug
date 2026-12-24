import { expect, test } from "@playwright/test";
import { createFolder, openOwnFolder, row, rowAction } from "./app";

test.describe("trash", () => {
  test("deletes one entry for good only after asking, and then empties the rest", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Eins", "Zwei", "Drei"]) {
      await createFolder(page, name);
      await rowAction(page, name, "In den Papierkorb");
      await expect(row(page, name)).toHaveCount(0);
    }
    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "Zwei endgültig löschen" }).click();
    await expect(dialog.getByRole("heading")).toHaveText("„Zwei“ endgültig löschen?");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(row(page, "Zwei")).toBeVisible();

    await page.getByRole("button", { name: "Zwei endgültig löschen" }).click();
    await dialog.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(page.getByTestId("node-table-status")).toHaveText("„Zwei“ endgültig gelöscht");
    // Neueste zuerst: Nach „Zwei“ kommt „Eins“; dort geht es mit der Tastatur weiter.
    await expect(row(page, "Eins").getByRole("button", { name: "Eins wiederherstellen" })).toBeFocused();

    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await dialog.getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Papierkorb geleert" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();
    await page.reload();
    await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
  });

  test("keeps the focus on the page when emptying fails", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Eins");
    await rowAction(page, "Eins", "In den Papierkorb");
    await expect(row(page, "Eins")).toHaveCount(0);
    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
    await page.route("**/api/trash", (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } })
        : route.fallback(),
    );

    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(page.getByRole("alert")).toHaveText("Gestört.");
    await expect(row(page, "Eins")).toBeVisible();
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();
  });

  test("keeps the focus at the list when its last entry leaves", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Eins");
    await page.getByRole("button", { name: "Aktionen für Eins" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "In den Papierkorb" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("node-table-empty")).toBeFocused();
    await expect(page.getByTestId("node-table-empty")).toContainText("Dieser Ordner ist leer");

    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
    await page.getByRole("button", { name: "Eins endgültig löschen" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: "Endgültig löschen" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("node-table-empty")).toBeFocused();
    await expect(page.getByTestId("node-table-empty")).toHaveText("Der Papierkorb ist leer.");
  });
});
