import { writeFileSync } from "node:fs";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { checkSignatures } from "@schreibzeug/pdf-sign";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { cuttableConnection } from "./connection";
import { type Field, openField, textIn, typeIntoField } from "./pdf-page";
import { scannedLetter, shownText } from "./scan";
import { chooseMenu, formular, openPdf, rotate, rotationOf, signDigitally, signed } from "./signed-pdf";
import { refuseFullScreen, shownSlide } from "./slide-show";
import { test } from "./test";

/**
 * Eine Version, die nicht aus der Sitzung kommt, signiert, mit erkanntem Text oder wiederhergestellt: Wer die Datei
 * offen hat, bekommt sie, und weder sein nächstes Speichern (#743) noch eine alte Kopie (#624) verdrängt sie.
 */

const stored = (page: Page) => storedDocx(page, openFileId(page));
const nameIn = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getForm().getTextField("name").getText();
const signatureNotice = (page: Page) => page.getByTestId("signature-notice");
const expectReplaced = (page: Page) =>
  expect(page.getByText("Hier siehst du die neue")).toBeVisible({ timeout: 60_000 });
const NAME: Field = { name: "name", at: [240, 716] };
const typeName = async (page: Page, text: string) => {
  await openField(page, NAME);
  await typeIntoField(page, "name", text);
};

/** Anna und Ben haben dasselbe PDF offen. */
const together = async (page: Page, browser: Browser, testInfo: TestInfo, pdf: Uint8Array) => {
  await openPdf(page, testInfo, pdf);
  const { page: ben, errors } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return { ben, errors };
};
const rotateAndSave = async (page: Page, angle = 90) => {
  await page.bringToFront();
  await rotate(page);
  await expect.poll(async () => rotationOf(await stored(page)), { timeout: 60_000 }).toBe(angle);
};

for (const before of [[], ["Auftrag"]])
  test(`Annas Signatur bleibt, wenn Ben das PDF offen hat und danach dreht, ${before.length} Signaturen vorher`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben } = await together(page, browser, testInfo, await signed(formular, ...before));
    await signDigitally(page, "Anna Berger");
    await expect(signatureNotice(page)).toContainText("Digital signiert von Anna Berger", {
      timeout: 60_000,
    });
    await expectReplaced(ben);
    await expect(signatureNotice(ben)).toContainText("Digital signiert von Anna Berger");
    expect((await checkSignatures(await stored(page))).at(-1)).toMatchObject({
      intact: true,
      coversWholeFile: true,
    });

    await rotateAndSave(ben);
    const signatures = await checkSignatures(await stored(ben));
    expect(signatures).toHaveLength(before.length + 1);
    expect(signatures.every(({ intact }) => intact)).toBe(true);
  });

test("was Ben gerade geändert hat, steht in der signierten Fassung, auch wenn es noch nicht gespeichert war", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await together(page, browser, testInfo, formular);
  await ben.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await ben.bringToFront();
  await typeName(ben, "Clara");
  await ben.keyboard.press("Enter");
  await page.bringToFront();
  await expect(page.getByTestId("editor-status")).toHaveText("Noch nicht gespeichert");
  await signDigitally(page, "Anna Berger");
  await expect(signatureNotice(page)).toContainText("Signatur gültig", { timeout: 60_000 });
  await expectReplaced(ben);
  expect(await nameIn(await stored(page))).toBe("Clara");
});

test("was Ben noch in einem offenen Feld hat, bleibt bei ihm stehen, und er erfährt, dass es nicht gespeichert ist", async ({
  page,
  browser,
}, testInfo) => {
  const { ben } = await together(page, browser, testInfo, formular);
  await ben.bringToFront();
  await typeName(ben, "Clara");
  await page.bringToFront();
  await signDigitally(page, "Anna Berger");
  await expect(signatureNotice(page)).toContainText("Signatur gültig", { timeout: 60_000 });
  await expect(ben.getByTestId("save-notice")).toContainText("Nicht gespeichert: Diese Datei wurde ersetzt", {
    timeout: 60_000,
  });
  await expect(ben.getByText("Hier siehst du die neue")).toHaveCount(0);
  expect(await checkSignatures(await stored(page))).toMatchObject([{ intact: true, coversWholeFile: true }]);
});

test("was Anna tippt, während ihre Signatur hochlädt, bleibt bei ihr stehen, und sie erfährt, dass es nicht gespeichert ist", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, formular);
  const uploading = Promise.withResolvers<void>();
  const typed = Promise.withResolvers<void>();
  await page.route("**/content", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    uploading.resolve();
    await typed.promise;
    await route.continue();
  });
  const dialog = await signDigitally(page, "Anna Berger");
  await uploading.promise;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await typeName(page, "Clara");
  typed.resolve();
  await expect(page.getByTestId("save-notice")).toContainText(
    "Nicht gespeichert: Diese Datei wurde ersetzt",
    {
      timeout: 60_000,
    },
  );
  expect(await textIn(page, NAME)).toBe("Clara");
  expect(await checkSignatures(await stored(page))).toMatchObject([{ intact: true, coversWholeFile: true }]);
});

test("was Anna vor dem Signieren geändert hat, hält ihre signierte Fassung: Sie öffnet sich, auch ohne Verbindung", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPdf(page, testInfo, formular);
  // Gesendet, aber noch nicht gespeichert, und dann reißt die Verbindung ab.
  await page.route("**/content", (route) => {
    const isSave = route.request().method() === "PUT";
    const isSigned = Boolean(route.request().headers()["x-schreibzeug-session-replaces"]);
    return isSave && !isSigned ? route.abort() : route.fallback();
  });
  await rotate(page);
  await page.waitForTimeout(2_500);
  await connection.cut();
  await signDigitally(page, "Anna Berger");
  await expect.poll(async () => (await checkSignatures(await stored(page))).length).toBe(1);
  expect(await rotationOf(await stored(page))).toBe(90);
  connection.allow();
  await expect(signatureNotice(page)).toContainText("Signatur gültig", { timeout: 60_000 });
});

test("ohne Verbindung signiert niemand über das hinweg, was andere inzwischen gespeichert haben", async ({
  page,
  browser,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const { ben, errors } = await together(page, browser, testInfo, formular);
  await connection.cut();
  await rotateAndSave(ben);
  await page.bringToFront();
  const dialog = await signDigitally(page, "Anna Berger");
  await expect(dialog.getByRole("alert")).toContainText("Jemand anderes hat das PDF inzwischen geändert");
  expect(await rotationOf(await stored(page))).toBe(90);

  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  // Was die Meldung rät: Ihr Editor bekommt Bens Änderung nicht mehr.
  connection.allow();
  await page.reload();
  await expectEditorReady(page, errors);
  await signDigitally(page, "Anna Berger");
  await expect(signatureNotice(page)).toContainText("Signatur gültig", { timeout: 60_000 });
  expect(await rotationOf(await stored(page))).toBe(90);
});

const openScan = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  const scan = testInfo.outputPath("scan.pdf");
  writeFileSync(scan, await scannedLetter(page));
  await upload(page, scan, "scan.pdf");
  await openDocument(page, "scan.pdf", collectErrors(page));
};
const recognize = async (page: Page) => {
  await page.getByTestId("scan-notice").getByRole("button", { name: "Text erkennen" }).click();
  const dialog = page.getByRole("dialog", { name: "Text erkennen" });
  await dialog.getByRole("button", { name: "Text erkennen" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 180_000 });
  await expect(page.getByTestId("scan-notice")).toHaveCount(0, { timeout: 60_000 });
};

test("der erkannte Text bleibt, wenn Ben das PDF offen hat und danach dreht", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  await openScan(page, testInfo);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await recognize(page);
  await expectReplaced(ben);
  await rotateAndSave(ben);
  expect(await shownText(await stored(ben))).toContain("Rechnung 4711");
});

test("eine wiederhergestellte Version bleibt, wenn Ben das Dokument offen hat und weiterschreibt", async ({
  page,
  browser,
}, testInfo) => {
  const type = async (editor: Page, text: string) => {
    await editor.bringToFront();
    await editor.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await editor.keyboard.type(text);
  };
  const text = async () => (await storedXml(page, openFileId(page))).replace(/<[^>]+>/g, "");
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Brief");
  await expectEditorReady(page, collectErrors(page));
  await type(page, "Alt");
  await save(page);
  const old = (
    (await (await page.request.get(`/api/nodes/${openFileId(page)}`)).json()) as { version: number }
  ).version;
  await type(page, "Falsch");
  await save(page);
  expect(await text()).toContain("Falsch");
  const { page: ben, errors } = await openAs(browser, page.url(), testInfo);

  await page.bringToFront();
  await chooseMenu(page, "Datei", "Versionen");
  await page.getByRole("button", { name: `Version ${old} wiederherstellen` }).click();
  await expect.poll(text).not.toContain("Falsch");
  await expectReplaced(ben);
  await expectEditorReady(ben, errors);
  await type(ben, "Bens");
  await expect.poll(text, { timeout: 60_000 }).toContain("Bens");
  expect(await text()).toContain("Alt");
  expect(await text()).not.toContain("Falsch");
  await expectEditorReady(page, collectErrors(page));
});

test("eine laufende Vorführung geht weiter; erst danach öffnet die neue Fassung", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("button", { name: "Präsentieren" }).click();
  const isShowing = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect.poll(isShowing).toBe(true);
  const url = `/api/files/${openFileId(page)}/content`;
  const data = await (await page.request.get(url)).body();
  expect((await page.request.put(url, { data })).ok()).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveText("Seite neu laden");
  await page.waitForTimeout(1_500);
  expect(await isShowing()).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await expectReplaced(page);
});

test("ebenso ohne Vollbild, wenn der Browser keines gibt", async ({ page }, testInfo) => {
  await refuseFullScreen(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("button", { name: "Präsentieren" }).click();
  await expect.poll(() => shownSlide(page)).toBe(0);
  const url = `/api/files/${openFileId(page)}/content`;
  const data = await (await page.request.get(url)).body();
  expect((await page.request.put(url, { data })).ok()).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveText("Seite neu laden");
  await page.waitForTimeout(1_500);
  expect(await shownSlide(page)).toBe(0);
  await page.keyboard.press("Escape");
  await expectReplaced(page);
});

/** Annas Verbindung ist weg, ihr Tab bleibt offen; Carla ändert, macht `outside` und schließt. */
for (const { what, open, outside, kept } of [
  {
    what: "digitaler Unterschrift",
    open: (page: Page, testInfo: TestInfo) => openPdf(page, testInfo, formular),
    outside: async (carla: Page) => {
      await signDigitally(carla, "Carla Diehl");
      await expect(signatureNotice(carla)).toContainText("Signatur gültig", { timeout: 60_000 });
    },
    kept: async (pdf: Uint8Array) => expect(await checkSignatures(pdf)).toHaveLength(1),
  },
  {
    what: "Texterkennung",
    open: openScan,
    outside: recognize,
    kept: async (pdf: Uint8Array) => expect(await shownText(pdf)).toContain("Rechnung 4711"),
  },
])
  test(`Annas alte Kopie verdrängt nichts, was Carla gespeichert hat, auch nach ${what}`, async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const connection = await cuttableConnection(page);
    await open(page, testInfo);
    await connection.cut();
    const { page: carla } = await openAs(browser, page.url(), testInfo);
    await rotateAndSave(carla);
    await outside(carla);
    await carla.getByRole("button", { name: "Zurück" }).click();
    await expect(carla).not.toHaveURL(/\/edit\//);

    await page.bringToFront();
    const answer = page.waitForResponse((reply) => reply.request().method() === "PUT");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    expect((await answer).status()).toBe(409);
    await expect(page.getByTestId("save-notice")).toContainText("Nicht gespeichert");
    expect(await rotationOf(await stored(page))).toBe(90);
    await kept(await stored(page));
  });
