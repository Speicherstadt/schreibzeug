import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { openFileId, openOwnFolder, row, upload } from "./app";
import { violations } from "./axe";
import { encryptedPdf } from "./encrypted-pdf";

/**
 * Warum sich eine Datei nicht öffnet und was zu tun ist, in Worten für die Person (#774); nie der Text des Browsers,
 * der Engine oder des Konverters. Die Datei gilt nur als beschädigt, wenn sonst alles da ist.
 */

const LEAD = "Die Datei ließ sich nicht öffnen.";
const UNREADABLE = `${LEAD} Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.`;
const UNREACHABLE = `${LEAD} Der Server ist nicht erreichbar. Lade die Seite später neu.`;
const INCOMPLETE = `${LEAD} Die Seite hat im Browser nicht vollständig geladen. Lade sie neu.`;

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);
const notice = (page: Page) => page.getByTestId("save-notice");

const openRow = async (page: Page, name: string) => {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByTestId("editor-status")).toHaveText("Fehler beim Öffnen", { timeout: 45_000 });
};

const uploadBytes = async (page: Page, testInfo: TestInfo, name: string, buffer: Buffer) => {
  await openOwnFolder(page, testInfo);
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer });
  await expect(row(page, name)).toBeVisible();
};

for (const name of ["kaputt.xlsx", "kaputt.pdf"])
  test(`${name} says that it may be damaged, also as an older version`, async ({ page }, testInfo) => {
    const logged: string[] = [];
    page.on("console", (message) => message.type() === "error" && logged.push(message.text()));
    await uploadBytes(page, testInfo, name, Buffer.from("kein Archiv"));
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

test("a PDF that needs a password says so at once", async ({ page }, testInfo) => {
  const pdf = encryptedPdf({ title: "Vertrag", author: "Anna", text: "Notiz", password: "geheim" });
  await uploadBytes(page, testInfo, "geschützt.pdf", Buffer.from(pdf));
  await openRow(page, "geschützt.pdf");
  await expect(notice(page)).toHaveText(UNREADABLE);
});

/** Was beim Öffnen fehlt, und wie der Server darauf antwortet: gar nicht oder mit einem Fehler. */
const MISSING = [
  { what: "the page of the engine", path: "**/frame/editor/**", status: null, says: UNREACHABLE },
  {
    what: "the page of the engine",
    path: "**/frame/editor/**",
    status: 503,
    says: `${LEAD} Der Server antwortet nicht wie erwartet (HTTP 503). Lade die Seite später neu.`,
  },
  { what: "the scripts of the engine", path: "**/sdkjs/**", status: 503, says: INCOMPLETE },
  { what: "the rest of the engine", path: "**/sdk-all.js", status: 503, says: INCOMPLETE },
  { what: "the list of fonts", path: "**/AllFonts.js", status: 503, says: INCOMPLETE },
  { what: "jQuery", path: "**/jquery.min.js", status: null, says: INCOMPLETE },
  { what: "the fonts", path: "**/fonts/**", status: null, says: INCOMPLETE },
  { what: "the converter", path: "**/x2t/x2t.js", status: 500, says: INCOMPLETE },
  { what: "the converter's program", path: "**/x2t/x2t.wasm", status: 503, says: INCOMPLETE },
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

test("a network that goes while the file opens is not blamed on the file", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  // Die Schriften kommen zuletzt: Der Rahmen und der Konverter sind dann schon da.
  await page.context().route("**/fonts/**", async (route) => {
    await page.context().setOffline(true);
    await route.abort();
  });
  await openRow(page, "hello.docx");
  await expect(notice(page)).toHaveText(UNREACHABLE);
});

/** Was die Verbindung einer Person beendet, während ihre Datei noch öffnet; das Relay schickt sie dann weg (collab/hub.ts). */
const SENT_AWAY = [
  {
    what: "a sign-out in another tab",
    end: (page: Page) =>
      page.request.post("/api/auth/sign-out", {
        data: {},
        headers: { origin: new URL(page.url()).origin },
      }),
  },
  {
    what: "a file put into the trash",
    end: (page: Page) => page.request.post(`/api/nodes/${openFileId(page)}/trash`),
  },
];

for (const { what, end } of SENT_AWAY)
  test(`${what} while the file opens is not blamed on the file`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, testFile("hello.docx"), "hello.docx");
    // Auf die Schriften wartet die Engine zuletzt: Mit dem Relay ist sie dann schon verbunden.
    const asked = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    await page.context().route("**/fonts/**", async (route) => {
      asked.resolve();
      await ended.promise;
      await route.fallback();
    });
    await page.getByRole("link", { name: "hello.docx", exact: true }).click();
    await asked.promise;
    expect((await end(page)).ok()).toBe(true);
    await expect(notice(page)).toHaveText(INCOMPLETE, { timeout: 45_000 });
    ended.resolve();
  });
