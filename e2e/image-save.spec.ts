import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  collectErrors,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedMedia,
  upload,
} from "./app";
import { embeddedObject, withEmbeddedObject } from "./docx";
import { solidPng } from "./png";

/**
 * Lädt ein Bild des Dokuments beim Speichern nicht (#462, packages/editor-core/src/media.ts), wird nichts gespeichert,
 * und der Grund steht da. Ein Bild, das wieder entfernt wurde, hält das Speichern nicht auf: Die Engine behält seinen
 * Namen, das Dokument braucht es nicht mehr.
 */

for (const file of ["hello.docx", "preise.xlsx", "vortrag.pptx"])
  test(`an image in ${file} that does not load says why nothing was saved, and the next save works`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await openDocument(page, file, errors);
    const image = solidPng(120, 60, [200, 30, 40]);
    await insertImageFromMenu(page, image);
    const status = page.getByTestId("editor-status");
    await expect(status).toHaveAttribute("data-modified", "true");
    const stored: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/content")) stored.push(request.url());
    });
    for (const [answer, says] of [
      [
        { status: 404, json: { error: { kind: "not_found", code: "image_not_found", message: "Fort." } } },
        "Dieses Bild gibt es nicht.",
      ],
      [{ status: 503, body: "Wartung" }, "Der Server antwortet nicht wie erwartet (HTTP 503)."],
    ] as const) {
      await page.route(/\/media\//, (route) => route.fulfill(answer));
      await page.getByRole("button", { name: "Speichern", exact: true }).click();
      await expect(page.getByTestId("save-notice")).toHaveText(`Nicht gespeichert: ${says}`);
      await page.unroute(/\/media\//);
    }
    expect(stored).toEqual([]);
    await save(page);
    expect(await storedMedia(page, openFileId(page))).toContainEqual(image);
  });

test("without a network a new image does not hide the reason in the browser's words", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await insertImageFromMenu(page, solidPng(120, 60, [200, 30, 40]));
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByTestId("save-notice")).toContainText("Nicht gespeichert");
  await expect(page.getByTestId("save-notice")).toContainText("Der Server ist nicht erreichbar.");
  await page.context().setOffline(false);
  await save(page);
});

for (const file of ["hello.docx", "preise.xlsx", "vortrag.pptx"])
  test(`a removed image in ${file} that no longer loads does not keep it from being saved`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await openDocument(page, file, errors);
    const removed = solidPng(120, 60, [200, 30, 40]);
    await insertImageFromMenu(page, removed);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    const kept = solidPng(90, 90, [30, 40, 200]);
    await insertImageFromMenu(page, kept);
    let refused = 0;
    await page.route(new RegExp(`/media/${createHash("sha256").update(removed).digest("hex")}`), (route) => {
      refused++;
      return route.fulfill({ status: 404, body: "{}" });
    });
    await save(page);
    expect(refused).toBeGreaterThan(0);
    const media = await storedMedia(page, openFileId(page));
    expect(media).toContainEqual(kept);
    expect(media).not.toContainEqual(removed);
  });

test("a document can still be saved after an image did not load many times", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const image = solidPng(120, 60, [200, 30, 40]);
  await insertImageFromMenu(page, image);
  const notice = page.getByTestId("save-notice");
  // Every try makes x2t abort. After 16 of them in one worker saving a document failed for good.
  for (let attempt = 0; attempt < 20; attempt++) {
    // Each try gets an answer of its own, so the message shows that this one is over.
    await page.route(/\/media\//, (route) => route.fulfill({ status: 500 + attempt, body: "" }));
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(notice).toContainText(`HTTP ${500 + attempt}`);
    await page.unroute(/\/media\//);
  }
  await save(page);
  expect(await storedMedia(page, openFileId(page))).toContainEqual(image);
});

test("an embedded object that cannot be read is not saved empty", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const object = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3, 4]);
  const hello = new Uint8Array(await readFile(join(import.meta.dirname, "../test-files/hello.docx")));
  const docx = withEmbeddedObject(hello, object, solidPng(90, 45, [30, 40, 200]));
  await page.getByTestId("upload-input").setInputFiles({
    name: "objekt.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(docx),
  });
  await openDocument(page, "objekt.docx", errors);
  // x2t legt das Objekt neben die Bilder in "media/"; ab jetzt kann der Browser es nicht mehr lesen.
  const revoked = await page.getByTestId("engine-frame").evaluate((frame: HTMLIFrameElement) => {
    const win = frame.contentWindow as unknown as {
      URL: typeof URL;
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    const objects = Object.entries(win.AscCommon.g_oDocumentUrls.getUrls()).filter(([name]) =>
      /^media\/.*\.bin$/.test(name),
    );
    for (const [, url] of objects) win.URL.revokeObjectURL(url);
    return objects.length;
  });
  expect(revoked).toBe(1);
  await insertImageFromMenu(page, solidPng(120, 60, [200, 30, 40]));
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const notice = page.getByTestId("save-notice");
  await expect(
    page
      .getByTestId("editor-status")
      .getByText("Gespeichert", { exact: true })
      .or(notice.getByText(/^Nicht gespeichert: /)),
  ).toBeVisible();
  expect(embeddedObject(await storedDocx(page, openFileId(page)))).toEqual(object);
  // Das Objekt liegt im Browser; der Server hat damit nichts zu tun (#462).
  await expect(notice).toHaveText("Nicht gespeichert: Im Editor ist ein Fehler aufgetreten.");
});

test("a picture in a spreadsheet is still there after saving twice and leaving at once", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  const fileId = openFileId(page);
  const image = solidPng(120, 60, [200, 30, 40]);
  await insertImageFromMenu(page, image);
  // Die Engine schickt Änderungen etwa einmal je Sekunde ans Relay; ohne sie dort lehnt der Server das späte Speichern ab.
  await page.waitForTimeout(1_800);
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+s");
  await page.evaluate(() => history.back());
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // So lange braucht ein Speichern, das nach dem Schließen noch liefe.
  await page.waitForTimeout(3_000);
  await openDocument(page, "preise.xlsx", errors);
  await expect(async () => expect(await storedMedia(page, fileId)).toContainEqual(image)).toPass({
    timeout: 20_000,
  });
});
