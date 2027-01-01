import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createDocument, createFolder, openOwnFolder, row, rowAction, upload } from "./app";

/** Das Suchfeld: /, Zurück und Neuladen, Treffer öffnen, Fokus nach dem letzten. */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

test.describe("search", () => {
  test("sorts the hits by a column and copies one from the list", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await createFolder(page, "Helfer");
    await page.goto("/search?q=hel");
    const names = () =>
      page
        .getByTestId("node-table")
        .locator("tbody tr")
        .evaluateAll((rows) => rows.map((each) => each.getAttribute("data-node")));
    // The server's order (files first, the newest on top) is no column: no column says it is sorted.
    const name = page.getByRole("columnheader", { name: "Name" });
    await expect(row(page, "hello.docx")).toBeVisible();
    await expect(name).not.toHaveAttribute("aria-sort");
    await expect.poll(names).toEqual(["hello.docx", "Helfer"]);

    await name.getByRole("button").click();
    await expect(name).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(names).toEqual(["Helfer", "hello.docx"]);

    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(page.getByTestId("node-table-status")).toHaveText("„hello (Kopie).docx“ angelegt");
    await expect.poll(names).toEqual(["Helfer", "hello (Kopie).docx", "hello.docx"]);
    await expect(page.getByTestId("search-status")).toHaveText("3 Treffer");
  });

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
    // Said where a screen reader hears it, in a region that was there before the answer came.
    const status = page.getByTestId("search-status");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toHaveText("1 Treffer");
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
    await expect(status).toHaveText("Mindestens zwei Zeichen eingeben.");
    await field.fill("gibt es nicht 4711");
    await expect(status).toHaveText("Nichts gefunden.");

    // Typing changes the search in place: one step back leads to where the search began.
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kunden");
    await expect(field).toHaveValue("");
  });

  test("shows the earlier hits as stale while the next search loads", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Alt 1");
    await page.goto("/search?q=Alt");
    const table = page.getByTestId("search-results");
    await expect(row(page, "Alt 1")).toBeVisible();

    let answer: () => void = () => {};
    await page.route("**/api/search?q=Alts*", async (route) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      await route.continue();
    });
    await page.getByRole("searchbox", { name: "Dateien suchen" }).fill("Alts");
    await expect(page.getByTestId("search-status")).toHaveText("Sucht …");
    await expect(table).toHaveAttribute("aria-busy", "true");
    answer();
    await expect(page.getByTestId("search-status")).toHaveText("Nichts gefunden.");
  });

  test("does not say that nothing matches while the search after an empty one loads", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Rechnung");
    await page.goto("/search?q=xq4711");
    const empty = page.getByTestId("node-table-empty");
    await expect(empty).toHaveText("Kein Name enthält „xq4711“.");

    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/search?q=Rechnung*", async (route) => {
      await answered;
      await route.continue();
    });
    await page.getByRole("searchbox", { name: "Dateien suchen" }).fill("Rechnung");
    await expect(page.getByTestId("search-status")).toHaveText("Sucht …");
    await expect(empty).not.toContainText("Rechnung");
    answer();
    await expect(row(page, "Rechnung")).toBeVisible();
  });

  test("a long term without spaces stays inside the page on a phone", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await page.setViewportSize({ width: 360, height: 640 });
    const term = "Jahresabschluss_2026_Entwurf_final_ueberarbeitet_Steuerberatung.docx";
    await page.goto(`/search?q=${term}`);
    const empty = page.getByTestId("node-table-empty");
    await expect(empty).toHaveText(`Kein Name enthält „${term}“.`);
    expect(await empty.evaluate((note) => note.scrollWidth - note.clientWidth)).toBe(0);
  });

  test("Enter searches at once; an input method searches only what was confirmed", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    const folderUrl = page.url();
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    await expect(field).toHaveAttribute("enterkeyhint", "search");

    // A word still being composed (Japanese, Chinese, …) is not a search yet.
    await field.focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "めい", selectionStart: 2, selectionEnd: 2 });
    await page.waitForTimeout(600);
    expect(page.url()).toBe(folderUrl);
    await cdp.send("Input.insertText", { text: "めいや" });
    await expect(page).toHaveURL(/\/search\?q=%E3%82%81%E3%81%84%E3%82%84$/);

    await field.fill("ab");
    await field.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=ab$/, { timeout: 200 });
  });

  test("the slash typed with AltGr reaches the field, with Ctrl+Alt not", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    // AltGr arrives as Ctrl+Alt on Windows; only the AltGraph state tells it from a shortcut.
    const slash = (altGraph: boolean) =>
      page.evaluate((modifierAltGraph) => {
        const init = { key: "/", ctrlKey: true, altKey: true, bubbles: true, cancelable: true };
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { ...init, modifierAltGraph } as KeyboardEventInit),
        );
      }, altGraph);
    await slash(false);
    await expect(field).not.toBeFocused();
    await slash(true);
    await expect(field).toBeFocused();
  });

  test("opens a folder it found", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Steuer 2026");
    await page.goto(`/search?q=${encodeURIComponent("2026")}`);
    await page.getByRole("link", { name: "Steuer 2026", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Steuer 2026");
  });

  test("keeps the focus at the list when its last hit goes to the trash", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Lieferschein");
    await page.goto("/search?q=lieferschein");
    await page.getByRole("button", { name: "Aktionen für Lieferschein" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "In den Papierkorb" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("search-status")).toHaveText("Nichts gefunden.");
    await expect(page.getByTestId("node-table-empty")).toBeFocused();
    await expect(page.getByTestId("node-table-empty")).toHaveText("Kein Name enthält „lieferschein“.");
    // Die Bestätigung steht in der Zeile über der Tabelle und ginge sonst mit ihr verloren.
    await expect(page.getByTestId("node-table-status")).toContainText("Lieferschein");
  });

  test("keeps the hits and the confirmation when they cannot be loaded again after an action", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Lieferschein 1");
    await createFolder(page, "Lieferschein 2");
    await page.goto("/search?q=lieferschein");
    await expect(row(page, "Lieferschein 2")).toBeVisible();
    await page.route("**/api/search?*", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
    );
    await rowAction(page, "Lieferschein 1", "In den Papierkorb");
    await expect(page.getByText("Gestört.")).toBeVisible();
    await expect(row(page, "Lieferschein 2")).toBeVisible();
    await expect(page.getByTestId("node-table-status")).toHaveText(
      "„Lieferschein 1“ in den Papierkorb gelegt",
    );

    // Ein neuer Begriff, der scheitert, zeigt nicht die Treffer des alten.
    await page.getByRole("searchbox", { name: "Dateien suchen" }).fill("Rechnung");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Rechnung");
    await expect(page.getByText("Gestört.")).toBeVisible();
    await expect(row(page, "Lieferschein 2")).toHaveCount(0);
  });
});
