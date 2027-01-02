import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { openFileId, openOwnFolder, row, upload } from "./app";
import { violations } from "./axe";

/**
 * Warum sich eine Datei nicht öffnet, in Worten für die Person (#774): ohne Antwort „Der Server ist nicht
 * erreichbar.“, sonst woran es liegen kann; nie der Text des Browsers, der Engine oder des Konverters.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";
const UNREADABLE =
  "Die Datei ließ sich nicht öffnen. Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.";

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);
const notice = (page: Page) => page.getByTestId("save-notice");

const openRow = async (page: Page, name: string) => {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByTestId("editor-status")).toHaveText("Fehler beim Öffnen", { timeout: 45_000 });
};

const uploadBroken = async (page: Page, testInfo: TestInfo, name: string) => {
  await openOwnFolder(page, testInfo);
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from("kein Archiv") });
  await expect(row(page, name)).toBeVisible();
};

for (const name of ["kaputt.xlsx", "kaputt.pdf"])
  test(`${name} says that it may be damaged, also as an older version`, async ({ page }, testInfo) => {
    const logged: string[] = [];
    page.on("console", (message) => message.type() === "error" && logged.push(message.text()));
    await uploadBroken(page, testInfo, name);
    await openRow(page, name);
    await expect(notice(page)).toHaveText(UNREADABLE);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await violations(page)).toEqual([]);
    }
    // Was Konverter oder Engine sagten, steht für die Entwicklung in der Konsole.
    expect(logged.join("\n")).toMatch(/could not convert|engine reported/);

    await page.goto(`/edit/${openFileId(page)}?version=1`);
    await expect(notice(page)).toHaveText(UNREADABLE);
  });

/** Was beim Öffnen vom Server kommt, und wie er antwortet: gar nicht oder mit einem Fehler. */
const MISSING = [
  { what: "the page of the engine", path: "**/frame/editor/**", status: null, says: UNREACHABLE },
  {
    what: "the page of the engine",
    path: "**/frame/editor/**",
    status: 503,
    says: "Der Server antwortet nicht wie erwartet (HTTP 503).",
  },
  {
    what: "the scripts of the engine",
    path: "**/sdkjs/**",
    status: 503,
    says: "Der Editor hat nicht vollständig geladen. Lade die Seite neu.",
  },
  { what: "the converter", path: "**/x2t/x2t.js", status: null, says: UNREACHABLE },
  {
    what: "the converter's program",
    path: "**/x2t/x2t.wasm",
    status: 500,
    says: "Der Server antwortet nicht wie erwartet (HTTP 500).",
  },
];

for (const { what, path, status, says } of MISSING)
  test(`without ${what} (${status ?? "no answer"}) the file is not blamed`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, testFile("hello.docx"), "hello.docx");
    await page
      .context()
      .route(path, (route) => (status ? route.fulfill({ status, body: "Gestört." }) : route.abort()));
    await openRow(page, "hello.docx");
    await expect(notice(page)).toHaveText(says);
  });
