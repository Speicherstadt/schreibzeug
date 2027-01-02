import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  createFile,
  createFolder,
  expectEditorReady,
  rename,
  row,
  rowAction,
  rowMenuButton,
  save,
} from "./app";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";

/** Die App am lokalen Server mit Dateien in seinem Ordner. */

test.use({ baseURL: E2E_LOCAL_URL });

/** A folder of the test's own in "Dokumente", opened the way the desktop app opens the window. */
const openOwnFolder = async (page: Page, name: string) => {
  await mkdir(join(E2E_LOCAL_ROOT, name), { recursive: true });
  await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
};

const folderName = (title: string) => title.replace(/[^\p{L}\p{N} ]/gu, "").slice(0, 60);

test.describe("files on this computer", () => {
  test("refuses the app to anyone without the desktop app's key", async ({ page }) => {
    const response = await page.request.get("/api/nodes");
    expect(response.status()).toBe(401);
  });

  test("needs no network: a new folder is in the list at once", async ({ page }, testInfo) => {
    // Je Versuch ein eigener Ordner: Beim zweiten gäbe es „Neu hier“ schon.
    await openOwnFolder(page, `${folderName(testInfo.title)} ${testInfo.retry}`);
    // Der Rechner ist ohne Netz, die Dateien liegen auf ihm; `setOffline` sperrte auch localhost.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await createFolder(page, "Neu hier");
    await rename(page, "Neu hier", "Umbenannt");
    await expect(row(page, "Umbenannt")).toBeVisible();
    await expect(row(page, "Neu hier")).toHaveCount(0);
  });

  test("needs no network to download a file", async ({ page }, testInfo) => {
    const name = folderName(testInfo.title);
    await mkdir(join(E2E_LOCAL_ROOT, name), { recursive: true });
    await writeFile(join(E2E_LOCAL_ROOT, name, "Notiz.txt"), "x");
    await openOwnFolder(page, name);
    await expect(row(page, "Notiz.txt")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    const download = page.waitForEvent("download", { timeout: 5_000 });
    await rowAction(page, "Notiz.txt", "Herunterladen");
    expect((await download).suggestedFilename()).toBe("Notiz.txt");
  });

  test("shows the folder as Dokumente, without sharing, versions or a trash of its own", async ({
    page,
  }, testInfo) => {
    const name = folderName(testInfo.title);
    await writeFile(join(E2E_LOCAL_ROOT, `${name}.txt`), "x");
    await openOwnFolder(page, name);

    const areas = page.getByRole("navigation", { name: "Bereiche" });
    await expect(areas.getByRole("link")).toHaveText(["Dokumente", "Zuletzt", "Einstellungen"]);
    await expect(page.getByTestId("user-name")).toBeVisible();
    await expect(page.getByRole("button", { name: "Abmelden" })).toHaveCount(0);
    // The local server has no search (issue #145): the field is not offered.
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText(`Dokumente${name}`);

    await page.getByRole("link", { name: "Dokumente", exact: true }).first().click();
    const file = row(page, `${name}.txt`);
    await expect(file).toBeVisible();
    await expect(file.getByRole("button", { name: `${name}.txt teilen` })).toHaveCount(0);
    // On this computer: downloaded and copied, but no versions to go back to.
    await rowMenuButton(page, `${name}.txt`).click();
    const menu = page.getByRole("menu", { name: `Aktionen für ${name}.txt` });
    await expect(menu.getByRole("menuitem", { name: "Kopie erstellen" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Herunterladen" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Versionen" })).toHaveCount(0);
  });

  test("writes a note into the folder on disk, and asks when another program changed it", async ({
    page,
  }, testInfo) => {
    const name = folderName(testInfo.title);
    await openOwnFolder(page, name);
    await createFile(page, "Notiz (Markdown)", "Einkauf");
    const path = join(E2E_LOCAL_ROOT, name, "Einkauf.md");
    const text = page.getByTestId("text-editor").locator(".cm-content");
    await text.click();
    await page.keyboard.type("- Milch");
    const status = page.getByTestId("editor-status");
    await expect(status).toHaveText("Gespeichert");
    expect(await readFile(path, "utf8")).toBe("- Milch");

    // Another program writes the file while it is open here.
    await writeFile(path, "- Brot\n");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Eier");
    await expect(page.getByRole("dialog", { name: "Inzwischen geändert" })).toBeVisible();
    expect(await readFile(path, "utf8")).toBe("- Brot\n");
    await page.getByRole("button", { name: "Verwerfen und neu laden" }).click();
    await expect(text).toContainText("Brot");
    await expect(text).not.toContainText("Milch");
  });

  test("creates a document in the folder on disk and saves into it", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    const name = folderName(testInfo.title);
    await openOwnFolder(page, name);
    await createDocument(page, "Brief");
    await expectEditorReady(page, errors);
    const path = join(E2E_LOCAL_ROOT, name, "Brief.docx");
    expect(existsSync(path)).toBe(true);

    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await page.keyboard.type("Hallo vom Computer");
    await save(page);
    const document = unzipSync(new Uint8Array(await readFile(path)))["word/document.xml"];
    expect(new TextDecoder().decode(document)).toContain("Hallo vom Computer");
  });

  test("reaches the settings to choose the language", async ({ page }, testInfo) => {
    await openOwnFolder(page, folderName(testInfo.title));
    await page
      .getByRole("navigation", { name: "Bereiche" })
      .getByRole("link", { name: "Einstellungen", exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
    await expect(page.getByRole("combobox", { name: "Sprache" })).toBeVisible();
  });

  test("back from a file leads to its folder, which says that it must not be read", async ({
    page,
  }, testInfo) => {
    const name = folderName(testInfo.title);
    await mkdir(join(E2E_LOCAL_ROOT, name), { recursive: true });
    await writeFile(join(E2E_LOCAL_ROOT, name, "Notiz.txt"), "x");
    await openOwnFolder(page, name);
    const address = await page
      .getByRole("link", { name: "Notiz.txt", exact: true })
      .evaluate((link: HTMLAnchorElement) => link.href);
    // Die Antwort des lokalen Servers nachgestellt: Im Container der CI gelten Rechte nicht (root).
    await page.route(/\/api\/nodes\?parent=/, (route) =>
      route.fulfill({
        status: 403,
        json: { error: { kind: "forbidden", code: "folder_unreadable", message: "x" } },
      }),
    );
    // Ohne die Liste von eben: über die Adresse der Datei.
    await page.goto(address);
    await page.getByRole("button", { name: "Zurück", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Dir fehlt das Recht, den Ordner zu lesen.", {
      timeout: 15_000,
    });
  });

  test("a new file from the menu of an open one does not go elsewhere when the folder is read-only", async ({
    page,
  }, testInfo) => {
    const name = folderName(testInfo.title);
    await mkdir(join(E2E_LOCAL_ROOT, name), { recursive: true });
    await writeFile(join(E2E_LOCAL_ROOT, name, "Notiz.txt"), "x");
    await openOwnFolder(page, name);
    await page.getByRole("link", { name: "Notiz.txt", exact: true }).click();
    // Wie oben: nur der Ordner ist schreibgeschützt, der oberste nicht.
    await page.route("**/api/files/blank", (route) =>
      route.request().postDataJSON().parentId === null
        ? route.continue()
        : route.fulfill({
            status: 403,
            json: { error: { kind: "forbidden", code: "folder_read_only", message: "x" } },
          }),
    );
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    await page.getByRole("menuitem", { name: "Neues Dokument", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Neues Dokument" });
    const fileName = `${name.slice(0, 20)} neu ${testInfo.retry}`;
    await dialog.getByRole("textbox").fill(fileName);
    await dialog.getByRole("textbox").press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText(
      "Der Ordner ist schreibgeschützt. Du darfst darin nichts ändern.",
    );
    expect(existsSync(join(E2E_LOCAL_ROOT, `${fileName}.docx`))).toBe(false);
  });

  test("renames a file on disk", async ({ page }, testInfo) => {
    const name = folderName(testInfo.title);
    await mkdir(join(E2E_LOCAL_ROOT, name), { recursive: true });
    await writeFile(join(E2E_LOCAL_ROOT, name, "alt.txt"), "x");
    await openOwnFolder(page, name);
    await rename(page, "alt.txt", "neu.txt");
    await expect(row(page, "neu.txt")).toBeVisible();
    expect(existsSync(join(E2E_LOCAL_ROOT, name, "neu.txt"))).toBe(true);
    expect(existsSync(join(E2E_LOCAL_ROOT, name, "alt.txt"))).toBe(false);
  });
});

test("has no account menu on a phone, where nobody signs in", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await expect(page.getByRole("navigation", { name: "Bereiche" })).toBeVisible();
  // In the DOM, not only visible: the wrapper hides it from md up.
  await expect(page.locator('button[aria-label$="Konto"]')).toHaveCount(0);
});
