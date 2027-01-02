import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import {
  collectErrors,
  createFile,
  createFolder,
  goOffline,
  goOnline,
  openDocument,
  openFileId,
  openOwnFolder,
  upload,
} from "./app";
import { openDialog } from "./einvoice";

/**
 * Warum im Editor etwas nicht ging, in Worten für die Person (#462): ohne Antwort „Der Server ist nicht
 * erreichbar.“, sonst was hier im Browser scheiterte; nie der Text des Browsers, der Engine oder des Konverters.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const open = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile(name), name);
  await openDocument(page, name, errors);
};

const choose = async (page: Page, menu: string, item: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

const openRecipients = async (page: Page) => {
  await choose(page, "Serienbrief", "Empfänger wählen …");
  return page.getByRole("dialog", { name: "Empfänger wählen" });
};

const headerNotice = (page: Page) => page.getByTestId("editor-notice");

test("without an answer a copy of a text file says that the server cannot be reached", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Notiz");
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.click();
  await page.keyboard.type("hier");
  const elsewhere = await page.request.put(`/api/files/${openFileId(page)}/content`, { data: "nebenan" });
  expect(elsewhere.ok()).toBe(true);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
  await goOffline(page);
  await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(UNREACHABLE);
});

test("a copy of a text file for which no name is free says so", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Notiz");
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.click();
  await page.keyboard.type("hier");
  const elsewhere = await page.request.put(`/api/files/${openFileId(page)}/content`, { data: "nebenan" });
  expect(elsewhere.ok()).toBe(true);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
  const error = { kind: "name_taken", code: "name_taken", message: "Den Namen gibt es schon." };
  await page.route(/\/api\/files(\?|$)/, (route) => route.fulfill({ status: 409, json: { error } }));
  await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Für die Kopie ist kein Name frei.");
});

test("without an answer pages as a new PDF say that the server cannot be reached", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "formular.pdf");
  await goOffline(page);
  await choose(page, "Seiten", "Als neues PDF speichern");
  await expect(headerNotice(page)).toHaveText(`Seite 1 konnte nicht gespeichert werden: ${UNREACHABLE}`);
});

test("without an answer a signed PDF says that the server cannot be reached", async ({ page }, testInfo) => {
  const certificate = testInfo.outputPath("anna.p12");
  writeFileSync(certificate, makeP12("Anna Berger", "geheim"));
  await open(page, testInfo, "formular.pdf");
  await choose(page, "Kommentieren", "Digital signieren …");
  const dialog = page.getByRole("dialog", { name: "Digital signieren" });
  await dialog.getByLabel("Zertifikat (.p12 oder .pfx)").setInputFiles(certificate);
  await dialog.getByLabel("Passwort des Zertifikats").fill("geheim");
  // Nur das Speichern bleibt ohne Antwort: Der Code zum Signieren lädt erst jetzt.
  await page.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.fallback(),
  );
  await dialog.getByRole("button", { name: "Signieren" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    `Das signierte PDF konnte nicht gespeichert werden: ${UNREACHABLE}`,
  );
});

test("without an answer a mail merge says that the server cannot be reached", async ({ page }, testInfo) => {
  await open(page, testInfo, "einladung.docx");
  const dialog = await openRecipients(page);
  await dialog.getByTestId("recipients-input").setInputFiles(testFile("empfaenger.xlsx"));
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await goOffline(page);
  await page
    .getByRole("region", { name: "Serienbrief" })
    .getByRole("button", { name: "Serienbrief erstellen" })
    .click();
  await expect(headerNotice(page)).toHaveText(
    `Der Serienbrief konnte nicht erstellt werden: ${UNREACHABLE}`,
    { timeout: 60_000 },
  );
});

/** Ohne Netz, und der Browser hat die Schriften auch nicht im Zwischenspeicher; sonst gelänge das PDF (pdf-fonts.spec.ts). */
const goOfflineWithoutFonts = async (page: Page) => {
  await page.route("**/fonts/**", (route) => route.abort("internetdisconnected"));
  await goOffline(page);
};

test("without a network a PDF says that the server cannot be reached", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await goOfflineWithoutFonts(page);
  await choose(page, "Datei", "Als PDF herunterladen");
  await expect(headerNotice(page)).toHaveText(`Das PDF konnte nicht erstellt werden: ${UNREACHABLE}`);
});

test("without a network an e-invoice says that the server cannot be reached", async ({ page }, testInfo) => {
  await open(page, testInfo, "rechnung.docx");
  const dialog = await openDialog(page);
  await dialog
    .getByRole("group", { name: "Rechnungssteller" })
    .getByLabel("E-Mail")
    .fill("rechnung@lagertechnik-weber.example");
  await goOfflineWithoutFonts(page);
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  await expect(dialog.getByText("Die E-Rechnung konnte nicht erstellt werden")).toHaveText(
    `Die E-Rechnung konnte nicht erstellt werden: ${UNREACHABLE}`,
  );
});

test("a broken table of recipients is named as such, and another one can be chosen", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "einladung.docx");
  const dialog = await openRecipients(page);
  const input = dialog.getByTestId("recipients-input");
  await input.setInputFiles({
    name: "kaputt.xlsx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("kein Archiv"),
  });
  await expect(dialog.getByRole("alert")).toHaveText(
    "„kaputt.xlsx“: Die Tabelle ließ sich nicht lesen. Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.",
  );
  await input.setInputFiles(testFile("empfaenger.xlsx"));
  await expect(dialog.getByTestId("recipients-preview")).toContainText("3 Empfänger");
});

test("a converter that does not load is not blamed on the table", async ({ page }, testInfo) => {
  await open(page, testInfo, "einladung.docx");
  const dialog = await openRecipients(page);
  await page.context().route("**/x2t/x2t.wasm", (route) => route.abort());
  await dialog.getByTestId("recipients-input").setInputFiles({
    name: "kunden.ods",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("PK"),
  });
  await expect(dialog.getByRole("alert")).toHaveText(`„kunden.ods“: ${UNREACHABLE}`);
});

test("a file that is gone from the computer is not blamed on the server", async ({ page }, testInfo) => {
  await open(page, testInfo, "einladung.docx");
  const dialog = await openRecipients(page);
  // So antwortet der Browser, wenn die Datei zwischen Wählen und Lesen gelöscht wurde (File API, NotFoundError).
  await page.evaluate(() => {
    File.prototype.arrayBuffer = () =>
      Promise.reject(new DOMException("A requested file could not be found.", "NotFoundError"));
  });
  await dialog.getByTestId("recipients-input").setInputFiles(testFile("empfaenger.xlsx"));
  await expect(dialog.getByRole("alert")).toHaveText(
    "„empfaenger.xlsx“: Die Datei ließ sich nicht öffnen. Vielleicht wurde sie verschoben oder gelöscht. Wähle sie noch einmal aus.",
  );
  await expect(dialog.getByRole("button", { name: "Vom Computer …" })).toBeEnabled();
});

test("a folder of recipients that does not load says why and loads on request", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Kunden");
  await upload(page, testFile("einladung.docx"), "einladung.docx");
  await openDocument(page, "einladung.docx", errors);
  const dialog = await openRecipients(page);
  await page.route(/\/api\/nodes\?/, (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );
  // Die Meldung zu einer Tabelle gehört zum Ordner davor.
  await dialog.getByTestId("recipients-input").setInputFiles({
    name: "kaputt.xlsx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("kein Archiv"),
  });
  await expect(dialog.getByRole("alert")).toContainText("kaputt.xlsx");
  await dialog.getByRole("button", { name: "Ordner Kunden öffnen" }).press("Enter");
  await expect(dialog.getByRole("list", { name: "Kunden" })).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText("Gestört.", { timeout: 20_000 });
  await page.unroute(/\/api\/nodes\?/);
  await dialog.getByRole("button", { name: "Noch einmal" }).click();
  await expect(dialog.getByText("Keine Tabellen in diesem Ordner")).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("a folder of recipients says that it waits for the network", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Kunden");
  await upload(page, testFile("einladung.docx"), "einladung.docx");
  await openDocument(page, "einladung.docx", errors);
  const dialog = await openRecipients(page);
  await goOffline(page);
  await dialog.getByRole("button", { name: "Ordner Kunden öffnen" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(UNREACHABLE);
  await goOnline(page);
  await expect(dialog.getByText("Keine Tabellen in diesem Ordner")).toBeVisible();
});
