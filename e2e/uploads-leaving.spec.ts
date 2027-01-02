import { rmSync, writeFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { createFolder, credentialsFor, openOwnFolder, row } from "./app";

/** Wer während des Hochladens weitergeht, erfährt trotzdem, was nicht ankam, und der Tab schließt nicht ungefragt (#784). */

const files = (...names: string[]) =>
  names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`Inhalt von ${name}`) }));

const choose = (page: Page, ...names: string[]) =>
  page.getByTestId("upload-input").setInputFiles(files(...names));

const nameIn = (route: Route) => /filename="([^"]+)"/.exec(route.request().postData() ?? "")?.[1];

/** Jede Datei wartet, bis sie freigegeben ist; „zwei.txt“ lehnt der Server dann ab. */
const holdUploads = async (page: Page) => {
  const gate = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    asked.resolve();
    await gate.promise;
    if (nameIn(route) !== "zwei.txt") return route.continue();
    await route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  return { asked: asked.promise, release: () => gate.resolve() };
};

const alert = (page: Page) => page.getByRole("alert");
const recent = (page: Page) => page.getByRole("link", { name: "Zuletzt", exact: true }).click();

/** Ob der Browser vor dem Schließen und Neuladen fragt. */
const asksBeforeLeaving = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));

test("an upload that fails after leaving the folder is reported in the next list", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  const uploads = await holdUploads(page);
  await choose(page, "eins.txt", "zwei.txt", "drei.txt");
  await uploads.asked;
  await recent(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");
  uploads.release();
  await expect(alert(page)).toContainText("Nicht hochgeladen: zwei.txt: Gestört.");
  await expect(row(page, "drei.txt")).toBeVisible();
});

test("an upload that fails while a file is open waits for the next list", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await choose(page, "offen.txt");
  await expect(row(page, "offen.txt")).toBeVisible();
  const uploads = await holdUploads(page);
  await choose(page, "zwei.txt", "drei.txt");
  await uploads.asked;
  await page.getByRole("link", { name: "offen.txt", exact: true }).click();
  await expect(page.getByTestId("text-editor")).toBeVisible();
  const last = page.waitForResponse((response) => response.url().endsWith("/api/files") && response.ok());
  uploads.release();
  await last;
  await page.goBack();
  await expect(alert(page)).toContainText("Nicht hochgeladen: zwei.txt: Gestört.");
});

test("back in the folder it says how many files are still being uploaded", async ({ page }, testInfo) => {
  const own = await openOwnFolder(page, testInfo);
  await createFolder(page, "Innen");
  const uploads = await holdUploads(page);
  await choose(page, "eins.txt", "drei.txt");
  await uploads.asked;
  await page.getByRole("link", { name: "Innen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Innen");
  const count = page.getByText("2 Dateien werden hochgeladen …").first();
  await expect(count).toHaveCount(0);
  await page.getByRole("navigation", { name: "Pfad" }).getByRole("link", { name: own, exact: true }).click();
  await expect(count).toBeVisible();
  uploads.release();
  await expect(row(page, "drei.txt")).toBeVisible();
  await expect(count).toHaveCount(0);
});

test("the browser asks before leaving as long as something is being uploaded, on every page", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  expect(await asksBeforeLeaving(page)).toBe(false);
  const uploads = await holdUploads(page);
  await choose(page, "eins.txt");
  await uploads.asked;
  expect(await asksBeforeLeaving(page)).toBe(true);
  await recent(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");
  expect(await asksBeforeLeaving(page)).toBe(true);
  uploads.release();
  await expect(row(page, "eins.txt")).toBeVisible();
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false);
});

test("a second upload leaves the failures of the first", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  const uploads = await holdUploads(page);
  uploads.release();
  await choose(page, "zwei.txt");
  await expect(alert(page)).toContainText("zwei.txt: Gestört.");
  await choose(page, "drei.txt");
  await expect(row(page, "drei.txt")).toBeVisible();
  await expect(alert(page)).toContainText("zwei.txt: Gestört.");
});

test("what failed because the session ended stands there after signing in again", async ({
  page,
}, testInfo) => {
  const own = await openOwnFolder(page, testInfo);
  const { email, password } = credentialsFor(testInfo);
  await page.context().clearCookies();
  await choose(page, "eins.txt", "drei.txt");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(own);
  await expect(alert(page)).toContainText("eins.txt: Bitte melde dich an.");
  await expect(alert(page)).toContainText("drei.txt: Bitte melde dich an.");
});

test("an upload whose answer got lost may have arrived", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await choose(page, "eins.txt");
  await expect(alert(page)).toContainText("„eins.txt“ ist vielleicht schon angelegt.");
  await expect(row(page, "eins.txt")).toBeVisible();
});

test("a file that can no longer be read was not uploaded, not perhaps", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  const [first, gone] = ["eins.txt", "weg.txt"].map((name) => testInfo.outputPath(name)) as [string, string];
  for (const path of [first, gone]) writeFileSync(path, "Inhalt");
  const uploads = await holdUploads(page);
  await page.getByTestId("upload-input").setInputFiles([first, gone]);
  await uploads.asked;
  rmSync(gone);
  uploads.release();
  await expect(alert(page)).toContainText("Nicht hochgeladen: weg.txt: Die Datei ließ sich nicht lesen.");
  await expect(alert(page)).not.toContainText("vielleicht schon");
  await expect(row(page, "eins.txt")).toBeVisible();
});

/** Fragt wie die Desktop-App vor dem Schließen (asking.rs); ohne Antwort schließt sie. */
const mayClose = (page: Page) =>
  page.evaluate(() => (window as { schreibzeugMayClose?: () => unknown }).schreibzeugMayClose?.() ?? true);
const asDesktopApp = (page: Page) =>
  page.addInitScript(() => Object.assign(window, { schreibzeugDesktop: true }));

test("closing the desktop app's window anyway stops the upload, without a message", async ({
  page,
}, testInfo) => {
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const uploads = await holdUploads(page);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/files")) sent.push(request.url());
  });
  await choose(page, "eins.txt", "drei.txt");
  await uploads.asked;
  expect(await mayClose(page)).toBe("asking");
  const stopped = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/files"));
  await page.getByRole("button", { name: "Trotzdem schließen" }).click();
  await stopped;
  await expect.poll(() => mayClose(page)).toBe(true);
  await expect(page.getByText(/hochgeladen …/)).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test("the desktop app asks for a failure no list has shown, but not after signing out", async ({
  page,
}, testInfo) => {
  await asDesktopApp(page);
  await openOwnFolder(page, testInfo);
  const uploads = await holdUploads(page);
  await choose(page, "zwei.txt");
  await uploads.asked;
  await page.getByRole("link", { name: "Einstellungen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
  uploads.release();
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false);
  expect(await mayClose(page)).toBe("asking");
  await expect(page.getByRole("dialog")).toContainText("zwei.txt: Gestört.");
  await page.getByRole("button", { name: "Bleiben" }).click();
  await page.getByRole("button", { name: "Abmelden", exact: true }).click();
  await expect(page.getByLabel("E-Mail")).toBeVisible();
  // So lange gilt „Bleiben“ noch (desktop.ts ANSWER_MS).
  await expect.poll(() => mayClose(page)).toBe(true);
});
