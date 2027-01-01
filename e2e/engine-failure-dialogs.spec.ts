import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { collectErrors, openDocument, openFileId, openOwnFolder, storedXml, upload } from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { paragraphTexts } from "./docx";
import { countSaves, expectFailed, failEngine, notice } from "./engine-failure";
import { callTool, writeToken } from "./mcp";
import { goTo } from "./sheet";
import { openRequests } from "./signing";

/**
 * Was beim Ausfall der Engine schon offen war, darf danach nichts mehr aus ihrem Stand speichern
 * oder ablegen (docs/internals/engine-interface.md, „When the engine fails“).
 */

const open = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
};

const editorFailed = (page: Page) => expect(page.getByTestId("editor-status")).toHaveText("Fehler im Editor");

test("an open signing dialog stores nothing and says why", async ({ page }, testInfo) => {
  const certificate = testInfo.outputPath("anna.p12");
  writeFileSync(certificate, makeP12("Anna Berger", "geheim"));
  await open(page, testInfo, "formular.pdf");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Kommentieren", exact: true }).click();
  await page.getByRole("menuitem", { name: "Digital signieren …" }).click();
  const dialog = page.getByRole("dialog", { name: "Digital signieren" });
  await dialog.getByLabel("Zertifikat (.p12 oder .pfx)").setInputFiles(certificate);
  await dialog.getByLabel("Passwort des Zertifikats").fill("geheim");
  const saves = countSaves(page);
  await failEngine(page);
  await editorFailed(page);
  await dialog.getByRole("button", { name: "Signieren" }).click();
  await expect.poll(async () => saves.length > 0 || (await dialog.getByRole("alert").count()) > 0).toBe(true);
  expect(saves).toEqual([]);
  await expect(dialog.getByRole("alert")).toContainText("Im Editor ist ein Fehler aufgetreten.");
});

test("a request for signatures says that the changes are not saved", async ({ page }, testInfo) => {
  await open(page, testInfo, "formular.pdf");
  await page.getByRole("toolbar").getByRole("button", { name: "Leere Seite einfügen", exact: true }).click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 3$/);
  const dialog = await openRequests(page);
  const saves = countSaves(page);
  await failEngine(page);
  await editorFailed(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Die Änderungen ließen sich nicht speichern");
  expect(saves).toEqual([]);
});

test("the archive's dialog and its menu entry are gone", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const file = page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true });
  const entry = page.getByRole("menuitem", { name: `In ${E2E_ARCHIVE_NAME} ablegen …` });
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  await file.click();
  await entry.click();
  await expect(dialog).toBeVisible();
  await failEngine(page);
  await expectFailed(page);
  await expect(dialog).toHaveCount(0);
  await file.click();
  await expect(page.getByRole("menuitem", { name: "Herunterladen", exact: true })).toBeVisible();
  await expect(entry).toHaveCount(0);
});

test("an assistant's job that waits for the person's consent changes nothing", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const id = openFileId(page);
  const token = await writeToken(page.request);
  const job = callTool(page.request, token, "replace_text", {
    id,
    search: "Schreibzeug",
    replace: "Claude",
  });
  const allow = page.getByRole("button", { name: "Erlauben" });
  await expect(allow).toBeVisible();
  const saves = countSaves(page);
  await failEngine(page);
  await expect(allow).toHaveCount(0);
  expect((await job).isError).toBe(true);
  expect(saves).toEqual([]);
  expect(paragraphTexts(await storedXml(page, id))[0]).toBe("Hallo Schreibzeug");
});

const pick = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
};

for (const { file, menu, entry, title } of [
  { file: "hello.docx", menu: "Einfügen", entry: "Tabelle …", title: "Tabelle einfügen" },
  { file: "umsatz.xlsx", menu: "Einfügen", entry: "Pivot-Tabelle …", title: "Pivot-Tabelle einfügen" },
  { file: "umsatz.xlsx", menu: "Daten", entry: "Dropdown-Liste …", title: "Dropdown-Liste" },
  { file: "formular.pdf", menu: "Kommentieren", entry: "Unterschreiben …", title: "Unterschreiben" },
] as const) {
  test(`the dialog „${title}“ makes way for the notice`, async ({ page }, testInfo) => {
    await open(page, testInfo, file);
    if (file === "umsatz.xlsx") await goTo(page, "B3");
    await pick(page, menu, entry);
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await failEngine(page);
    await editorFailed(page);
    await expect(dialog).toHaveCount(0);
    await expect(notice(page)).toBeVisible();
  });
}

test("sheets can still be switched, but not renamed, added or deleted", async ({ page }, testInfo) => {
  await open(page, testInfo, "preise.xlsx");
  const tabs = page.getByRole("tab");
  const names = await tabs.allTextContents();
  await tabs.first().dblclick();
  await expect(page.getByLabel("Name des Blatts")).toBeVisible();
  await failEngine(page);
  await editorFailed(page);
  // Der offene Dialog weicht, und auch ein neuer Doppelklick öffnet keinen.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tabs.first().dblclick();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Blatt hinzufügen" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Blatt bearbeiten" })).toBeDisabled();

  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  expect(await tabs.allTextContents()).toEqual(names);
});
