import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { openAs, openFileId, save, storedDocx, storedMedia } from "./app";
import { copyHtml, dropFile, EDITORS, frame, LOGO_URL, openNew } from "./pasted-pictures";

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
    const { promise: held, resolve: go } = Promise.withResolvers<void>();
    await page.route("**/api/files/*/media", async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    await copyHtml(page, HTML);
    await frame(page).click({ position: text });
    await page.waitForTimeout(500);
    net.slow = true;
    if (how === "drop") await dropFile(page, "logo.png", "image/png");
    else await page.keyboard.press("Control+v");
    await expect(page.getByRole("status").filter({ hasText: "Bilder werden" })).toBeVisible();
    await page.getByRole("button", { name: "Zurück" }).click();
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
