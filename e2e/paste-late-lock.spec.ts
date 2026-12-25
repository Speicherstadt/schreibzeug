import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { openAs, openFileId, save, storedDocx, storedMedia } from "./app";
import { copyHtml, dropFile, EDITORS, frame, LOGO_URL, openNew } from "./pasted-pictures";
import { test } from "./test";

/**
 * Ist noch jemand im Dokument, fragt die Engine vor dem Einfügen das Relay nach den Sperren. Bis zur Antwort
 * steht das Eingefügte nicht im Dokument, und wer dann geht, verlöre es (pasting.ts, #379).
 */

const [TEXT, SLIDES, SHEET] = EDITORS;
/** Die Engine selbst gibt nach 10 s auf (sdkjs common/docscoapi.js `errorTimeOut`). */
const ANSWER_AFTER_MS = 7_000;
const HTML = `<p>Davor</p><p><img src="${LOGO_URL}" width="60" height="40"></p><p>Danach</p>`;

const storedText = async (page: Page, parts: RegExp) =>
  Object.entries(unzipSync(await storedDocx(page, openFileId(page))))
    .filter(([name]) => parts.test(name))
    .map(([, bytes]) => strFromU8(bytes))
    .join("");

/** Hält das Hochladen der Bilder auf, bis der Test es weiterlässt. */
const holdUploads = async (page: Page) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route("**/api/files/*/media", async (route) => {
    await promise;
    await route.continue().catch(() => {});
  });
  return resolve;
};

const inserting = (page: Page) => page.getByRole("status").filter({ hasText: "Bilder werden" });
const back = (page: Page) => page.getByRole("button", { name: "Zurück" }).click();

for (const { kind, text, parts, how } of [
  { ...TEXT, how: "drop" },
  { ...SLIDES, how: "paste" },
  { ...SHEET, how: "paste" },
] as const)
  test(`${kind} – going back during a ${how} loses nothing when the answer about the locks is late`, async ({
    page,
    browser,
  }, testInfo) => {
    const net = { slow: false };
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      socket.connectToServer().onMessage((data) => {
        const isLate = net.slow && String(data).includes('"getLock"');
        setTimeout(() => socket.send(data), isLate ? ANSWER_AFTER_MS : 0);
      });
    });
    await openNew(page, testInfo, kind);
    const { page: other } = await openAs(browser, page.url(), testInfo);
    await other.waitForTimeout(1500);
    await page.bringToFront();
    const go = await holdUploads(page);
    await copyHtml(page, HTML);
    await frame(page).click({ position: text });
    await page.waitForTimeout(500);
    net.slow = true;
    if (how === "drop") await dropFile(page, "logo.png", "image/png");
    else await page.keyboard.press("Control+v");
    await expect(inserting(page)).toBeVisible();
    await back(page);
    go();
    await expect(frame(page)).toHaveCount(0, { timeout: 30_000 });

    // Gespeichert hat beim Verlassen die erste Person; die zweite bekommt es über das Relay.
    await other.waitForTimeout(1500);
    await other.bringToFront();
    await save(other);
    if (how === "drop") expect(await storedMedia(other, openFileId(other))).toHaveLength(1);
    else expect(await storedText(other, parts)).toMatch(/Davor[\s\S]*Danach/);
    await other.context().close();
  });

test("Tabelle – going back loses nothing when a save has to be answered before the locks", async ({
  page,
  browser,
}, testInfo) => {
  const net = { slow: false, saves: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      if (String(data).includes('"isSaveLock"')) net.saves += 1;
      server.send(data);
    });
    server.onMessage((data) => void setTimeout(() => socket.send(data), net.slow ? 5_000 : 0));
  });
  await openNew(page, testInfo, SHEET.kind);
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await other.waitForTimeout(1500);
  await page.bringToFront();
  const go = await holdUploads(page);
  await copyHtml(page, HTML);
  await frame(page).click({ position: SHEET.text });
  await page.waitForTimeout(500);
  net.slow = true;
  const before = net.saves;
  await page.keyboard.type("x");
  await page.keyboard.press("Enter");
  // Solange die Engine speichert, stellt sie die Frage nach den Sperren zurück (common/docscoapi.js `askLock`).
  await expect.poll(() => net.saves, { intervals: [30] }).toBeGreaterThan(before);
  await page.keyboard.press("Control+v");
  await expect(inserting(page)).toBeVisible();
  await back(page);
  go();
  await expect(frame(page)).toHaveCount(0, { timeout: 60_000 });
  expect(await storedText(other, SHEET.parts)).toMatch(/Davor[\s\S]*Danach/);
  await other.context().close();
});

for (const { kind, text } of [TEXT, SLIDES])
  test(`${kind} – without a connection nobody waits for locks once it is pasted`, async ({
    page,
    browser,
  }, testInfo) => {
    const links: Array<() => void> = [];
    const net = { down: false };
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      if (net.down) return void socket.close();
      socket.connectToServer();
      links.push(() => void socket.close());
    });
    await openNew(page, testInfo, kind);
    const { page: other } = await openAs(browser, page.url(), testInfo);
    await other.waitForTimeout(1500);
    await page.bringToFront();
    const go = await holdUploads(page);
    await copyHtml(page, HTML);
    await frame(page).click({ position: text });
    await page.waitForTimeout(500);
    await page.keyboard.press("Control+v");
    await expect(inserting(page)).toBeVisible();
    net.down = true;
    for (const close of links) close();
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "false");
    await back(page);
    go();
    await expect(frame(page)).toHaveCount(0, { timeout: 8_000 });
    await other.context().close();
  });
