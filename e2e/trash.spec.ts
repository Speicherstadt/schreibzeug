/** Papierkorb in der Oberfläche: die Rückfrage, der Fokus, Leeren, ein Wiederherstellen, das scheitert. */

import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { createFolder, expectQuestion, openOwnFolder, row, rowAction } from "./app";
import { violations } from "./axe";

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
    await expectQuestion(
      dialog,
      "Der Ordner und alles, was mit ihm in den Papierkorb kam, gehen mit allen Versionen, Freigaben und Unterschriften-Vorgängen verloren. Das lässt sich nicht rückgängig machen.",
    );
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(row(page, "Zwei")).toBeVisible();

    await page.getByRole("button", { name: "Zwei endgültig löschen" }).click();
    await dialog.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(page.getByTestId("node-table-status")).toHaveText("„Zwei“ endgültig gelöscht");
    // Neueste zuerst: Nach „Zwei“ kommt „Eins“; dort geht es mit der Tastatur weiter.
    await expect(row(page, "Eins").getByRole("button", { name: "Eins wiederherstellen" })).toBeFocused();

    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await expectQuestion(
      dialog,
      "Alles im Papierkorb geht mit allen Versionen, Freigaben und Unterschriften-Vorgängen verloren. Das lässt sich nicht rückgängig machen.",
    );
    await dialog.getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
    await expect(page.getByRole("status").filter({ hasText: "Papierkorb geleert" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();
    await page.reload();
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
  });

  test("says so above the table when emptying fails, and keeps the focus on the page", async ({
    page,
  }, testInfo) => {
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
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Papierkorb nicht geleert: Gestört.");
    await expect(row(page, "Eins")).toBeVisible();
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();

    await alert.getByRole("button", { name: "Schließen" }).press("Enter");
    await expect(alert).toHaveCount(0);
    // Nicht auf eine Zeile: Dort stellte das nächste Enter einen Eintrag wieder her, um den es nicht ging.
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();

    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(alert).toHaveCount(1);
    await page.getByRole("button", { name: "Eins wiederherstellen" }).click();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(alert).toHaveCount(0);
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

    await page.getByRole("link", { name: "Meine Dateien", exact: true }).click();
    await createFolder(page, "Zwei");
    await rowAction(page, "Zwei", "In den Papierkorb");
    await expect(row(page, "Zwei")).toHaveCount(0);
    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
    await page.getByRole("button", { name: "Zwei wiederherstellen" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("node-table-empty")).toBeFocused();
    await expect(page.getByTestId("node-table-empty")).toHaveText("Der Papierkorb ist leer.");
  });

  test("restores once, however often the button is pressed meanwhile", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Eins");
    await rowAction(page, "Eins", "In den Papierkorb");
    await expect(row(page, "Eins")).toHaveCount(0);
    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
    let requests = 0;
    let answer = () => {};
    const pressed = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/restore", async (route) => {
      requests += 1;
      await pressed;
      await route.continue();
    });
    const restore = page.getByRole("button", { name: "Eins wiederherstellen" });
    await restore.focus();
    await page.keyboard.press("Enter");
    await expect(restore).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    answer();
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
    expect(requests).toBe(1);
  });

  test.describe("when restoring fails", () => {
    const FAILED = "„Eins“ nicht wiederhergestellt: Gestört.";

    /** Der Papierkorb mit „Zwei“ und „Eins“; das Wiederherstellen von „Eins“ scheitert, bis `heal` läuft. */
    const openTrash = async (page: Page, testInfo: TestInfo) => {
      await openOwnFolder(page, testInfo);
      for (const name of ["Eins", "Zwei"]) {
        await createFolder(page, name);
        await rowAction(page, name, "In den Papierkorb");
        await expect(row(page, name)).toHaveCount(0);
      }
      const nodes = (await (await page.request.get("/api/trash")).json()) as { id: string; name: string }[];
      const id = nodes.find(({ name }) => name === "Eins")?.id;
      await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
      const url = `**/api/nodes/${id}/restore`;
      await page.route(url, (route) =>
        route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
      );
      return () => page.unroute(url);
    };

    test("says so above the table and keeps the focus on the button", async ({ page }, testInfo) => {
      const heal = await openTrash(page, testInfo);
      const restore = page.getByRole("button", { name: "Eins wiederherstellen" });
      await restore.focus();
      await page.keyboard.press("Enter");
      const alert = page.getByRole("alert");
      await expect(alert).toContainText(FAILED);
      await expect(restore).toBeFocused();
      // In der Tabelle wäre sie nur bei Hover oder Fokus in der Zeile zu sehen.
      await expect(page.getByRole("table").getByRole("alert")).toHaveCount(0);

      await alert.getByRole("button", { name: "Schließen" }).click();
      await expect(alert).toHaveCount(0);

      await restore.click();
      await expect(alert).toContainText(FAILED);
      await heal();
      await page.getByRole("button", { name: "Zwei wiederherstellen" }).click();
      await expect(row(page, "Zwei")).toHaveCount(0);
      await expect(alert).toHaveCount(0);
      await expect(restore).toBeFocused();
    });

    test("takes the message away once the trash is emptied", async ({ page }, testInfo) => {
      await openTrash(page, testInfo);
      await page.getByRole("button", { name: "Eins wiederherstellen" }).click();
      await expect(page.getByRole("alert")).toContainText(FAILED);
      await page.getByRole("button", { name: "Papierkorb leeren" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
      await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
      await expect(page.getByRole("alert")).toHaveCount(0);
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`uses the width of the list on a phone (${scheme})`, async ({ page }, testInfo) => {
        await page.emulateMedia({ colorScheme: scheme });
        await openTrash(page, testInfo);
        await page.setViewportSize({ width: 360, height: 640 });
        await page.getByRole("button", { name: "Eins wiederherstellen" }).click();
        const alert = page.getByRole("alert");
        await expect(alert).toContainText(FAILED);
        const widths = await Promise.all(
          [alert, page.getByRole("table")].map(async (part) => (await part.boundingBox())?.width ?? 0),
        );
        expect(widths[0]).toBeCloseTo(widths[1] ?? 0, 0);
        expect(await violations(page, "main")).toEqual([]);
      });
    }
  });
});
