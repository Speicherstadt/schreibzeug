import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  openDocument,
  openFileId,
  openOwnFolder,
  rename,
  save,
  signUp,
  upload,
} from "./app";
import { test } from "./test";

/** Der Titel des Tabs sagt, wo man ist (WCAG 2.4.2, #190). Die Gastseite prüft sign-link.spec.ts. */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

const area = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Bereiche" }).getByRole("link", { name, exact: true }).click();

test("every file page names itself in the tab", async ({ page }, testInfo) => {
  const folder = await openOwnFolder(page, testInfo);
  await expect(page).toHaveTitle(`${folder} – Schreibzeug`);
  for (const { link, title } of [
    { link: "Meine Dateien", title: "Meine Dateien" },
    { link: "Zuletzt", title: "Zuletzt" },
    { link: "Für mich freigegeben", title: "Für mich freigegeben" },
    { link: "Papierkorb", title: "Papierkorb" },
    { link: "Einstellungen", title: "Einstellungen" },
  ]) {
    await area(page, link);
    await expect(page).toHaveTitle(`${title} – Schreibzeug`);
  }
  await page.goto("/search?q=hello");
  await expect(page).toHaveTitle("Suche nach „hello“ – Schreibzeug");
  await page.goto("/gibt-es-nicht");
  await expect(page).toHaveTitle("Seite nicht gefunden – Schreibzeug");
  await page.goto("/edit/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveTitle("Datei öffnen – Schreibzeug");
});

test("a folder that does not open is not called after one's own files", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.goto("/folders/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveTitle("Ordner – Schreibzeug");
});

/** Hält die Antwort zu einem Ordner zurück, bis der Titel davor geprüft ist. */
const holdFolder = async (page: Page, folderId: string) => {
  const answer = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === "/api/nodes" && url.searchParams.get("parent") === folderId,
    async (route) => {
      await answer.promise;
      await route.continue();
    },
  );
  return answer.resolve;
};
const openFolderId = (page: Page) => new URL(page.url()).pathname.split("/").at(-1) ?? "";
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("a folder opened from a list has its name before it has loaded", async ({ page }, testInfo) => {
  const folder = await openOwnFolder(page, testInfo);
  const folderId = openFolderId(page);
  await page.goto("/");
  const link = page.getByRole("link", { name: folder, exact: true });
  await expect(link).toBeVisible();
  const release = await holdFolder(page, folderId);
  await link.click();
  await expect(page.getByText("Lädt …").first()).toBeVisible();
  await expect(heading(page)).toHaveText(folder);
  await expect(page).toHaveTitle(`${folder} – Schreibzeug`);
  release();
  await expect(page.getByRole("button", { name: "Hochladen" })).toBeVisible();
  await expect(heading(page)).toHaveText(folder);
});

test("a folder renamed since it was last open has its new name at once", async ({ page }, testInfo) => {
  const folder = await openOwnFolder(page, testInfo);
  const folderId = openFolderId(page);
  await area(page, "Meine Dateien");
  const renamed = `${folder} neu`;
  await rename(page, folder, renamed);
  const link = page.getByRole("link", { name: renamed, exact: true });
  await expect(link).toBeVisible();
  const release = await holdFolder(page, folderId);
  await link.click();
  await expect(page).toHaveURL(new RegExp(folderId));
  await expect(heading(page)).toHaveText(renamed);
  release();
});

test("an editor has the file's name, also after renaming, an older version its number", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const folder = await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await expect(page).toHaveTitle("hello.docx – Schreibzeug");

  const name = page.getByRole("textbox", { name: "Dateiname" });
  await name.fill("Brief");
  await name.press("Enter");
  await expect(page).toHaveTitle("Brief.docx – Schreibzeug");

  const fileId = openFileId(page);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.type("Neu ");
  await save(page);
  await page.goto(`/edit/${fileId}?version=1`);
  await expect(page).toHaveTitle("Brief.docx, Version 1 – Schreibzeug");
  await page.goto(`/edit/${fileId}`);
  await expect(page).toHaveTitle("Brief.docx – Schreibzeug");

  // „Zurück“ zur Dateiliste nimmt den Dateinamen wieder weg.
  await page.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(page).toHaveTitle(`${folder} – Schreibzeug`);
});

test("the pages without a session have titles, also in English", async ({ page, browser }, testInfo) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Anmelden – Schreibzeug");
  await page.goto("/login?mode=signUp");
  await expect(page).toHaveTitle("Konto anlegen – Schreibzeug");
  await page.goto("/invite/gibt-es-nicht");
  await expect(page).toHaveTitle("Einladung – Schreibzeug");
  await page.goto("/reset/gibt-es-nicht");
  await expect(page).toHaveTitle("Neues Passwort – Schreibzeug");

  const context = await browser.newContext({ locale: "en-US" });
  const english = await context.newPage();
  await english.goto("/login");
  await expect(english).toHaveTitle("Sign in – Schreibzeug");
  await signUp(english, credentialsFor(testInfo));
  await english.goto("/settings");
  await expect(english).toHaveTitle("Settings – Schreibzeug");
  await english.goto("/open");
  await expect(english).toHaveTitle("Open file – Schreibzeug");
  await context.close();
});
