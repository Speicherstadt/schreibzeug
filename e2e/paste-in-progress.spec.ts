import { expect, type Page, type Request, type WebSocketRoute } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  chooseImage,
  collectErrors,
  expectEditorReady,
  openAs,
  openFileId,
  save,
  storedDocx,
  storedMedia,
} from "./app";
import {
  copyHtml,
  dropFile,
  EDITORS,
  engineFrame,
  frame,
  knownPictures,
  LOGO_URL,
  openNew,
  takesInput,
} from "./pasted-pictures";
import { solidPng } from "./png";
import { test } from "./test";

/** Was geschieht, während die Bilder eines Einfügens noch unterwegs sind (pasted-images.ts, #379). */

const blue = solidPng(30, 30, [0, 0, 200]);
const BOTH = /Davor[\s\S]*Danach/;
const PARTS = /^(word\/document|ppt\/slides\/slide1|xl\/sharedStrings)\.xml$/;
type Place = { x: number; y: number };

const storedText = async (page: Page, fileId: string) =>
  Object.entries(unzipSync(await storedDocx(page, fileId)))
    .filter(([name]) => PARTS.test(name))
    .map(([, bytes]) => strFromU8(bytes))
    .join("");

/** Fügt Text mit Bild ein und hält das Hochladen dieses ersten Bildes auf; `go` lässt es weiter. */
const pasteAndHold = async (page: Page, at: Place, end: "continue" | "abort" = "continue") => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const held = [promise];
  await page.route("**/api/files/*/media", async (route) => {
    const first = held.pop();
    await first;
    await (first && end === "abort" ? route.abort() : route.continue()).catch(() => {});
  });
  await copyHtml(page, `<p>Davor</p><p><img src="${LOGO_URL}" width="60" height="40"></p><p>Danach</p>`);
  await frame(page).click({ position: at });
  await page.keyboard.press("Control+v");
  await expect.poll(() => held.length).toBe(0);
  return resolve;
};

const inserting = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Bilder werden eingefügt … Tippen geht gleich wieder." });

const chooseFromMenu = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Bild …" }).click();
};

const dropHtml = async (page: Page, html: string) =>
  (await engineFrame(page)).evaluate((text) => {
    const { Asc, editor } = window as unknown as Record<"Asc" | "editor", { HtmlElement: HTMLElement }> & {
      Asc: { editor?: { HtmlElement: HTMLElement } };
    };
    for (const event of ["dragover", "drop"]) {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/html", text);
      const at = { clientX: 700, clientY: 300, bubbles: true, cancelable: true };
      (Asc.editor ?? editor).HtmlElement.dispatchEvent(new DragEvent(event, { ...at, dataTransfer }));
    }
  }, html);

for (const { kind, text } of EDITORS) {
  test(`${kind} – content dropped meanwhile leaves the pasted content and the editor alone`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const go = await pasteAndHold(page, text);
    const picture = `data:image/png;base64,${Buffer.from(blue).toString("base64")}`;
    await dropHtml(page, `<p>Gezogen</p><img src="${picture}">`);
    go();
    await takesInput(page);
    await save(page);
    expect(await storedText(page, openFileId(page))).toMatch(BOTH);
  });

  test(`${kind} – “Bild …” meanwhile goes in or says that it did not`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    const go = await pasteAndHold(page, text);
    const uploaded = page.waitForResponse(
      (reply) => reply.request().method() === "POST" && reply.url().endsWith("/media"),
    );
    await chooseImage(page, () => chooseFromMenu(page), blue);
    await uploaded;
    await page.waitForTimeout(500);
    const said = await page.getByTestId("editor-notice").filter({ hasText: "nicht eingefügt" }).count();
    go();
    await takesInput(page);
    await page.waitForTimeout(1000);
    await save(page);
    if (said === 0) expect(await storedMedia(page, openFileId(page))).toContainEqual(blue);
  });

  test(`${kind} – going back meanwhile does not lose the pasted content`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    const fileId = openFileId(page);
    const go = await pasteAndHold(page, text);
    await page.getByRole("button", { name: "Zurück" }).click();
    await page.waitForTimeout(500);
    go();
    await page.getByRole("link", { name: /^Ziel/ }).click();
    await expectEditorReady(page, collectErrors(page));
    await expect.poll(() => storedText(page, fileId)).toMatch(BOTH);
  });
}

for (const { kind, text } of EDITORS) {
  test(`${kind} – says that pictures are on their way for as long as nothing can be typed`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const goOn = await pasteAndHold(page, text);
    await expect(inserting(page)).toBeVisible();
    // Länger als eine kurze Meldung steht (use-notice.ts).
    await page.waitForTimeout(6500);
    await expect(inserting(page)).toBeVisible();
    goOn();
    await takesInput(page);
    await expect(inserting(page)).toHaveCount(0);

    await page.unrouteAll({ behavior: "ignoreErrors" });
    const { promise, resolve } = Promise.withResolvers<void>();
    await page.route("**/api/files/*/media", async (route) => {
      await promise;
      await route.continue();
    });
    await dropFile(page, "logo.png", "image/png");
    await expect(inserting(page)).toBeVisible();
    resolve();
    await takesInput(page);
    await expect(inserting(page)).toHaveCount(0);
  });
}

for (const { kind, text } of EDITORS) {
  test(`${kind} – “Bild …” chosen meanwhile is stored too when going back`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    const fileId = openFileId(page);
    const go = await pasteAndHold(page, text);
    const uploaded = page.waitForResponse(
      (reply) => reply.request().method() === "POST" && reply.url().endsWith("/media"),
    );
    await chooseImage(page, () => chooseFromMenu(page), blue);
    await uploaded;
    await page.getByRole("button", { name: "Zurück" }).click();
    go();
    await expect(frame(page)).toHaveCount(0, { timeout: 20_000 });
    expect(await storedMedia(page, fileId)).toContainEqual(blue);
  });
}

for (const { kind, text } of [EDITORS[0], EDITORS[2]]) {
  test(`${kind} – undo clicked meanwhile keeps the pasted content for everyone`, async ({
    page,
    browser,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const fileId = openFileId(page);
    const { page: other } = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await frame(page).click({ position: text });
    await page.keyboard.type("Vorher");
    await page.keyboard.press("Enter");
    // Erst was schon gesendet ist, nimmt die Engine über das Relay zurück.
    await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert", { timeout: 20_000 });
    const go = await pasteAndHold(page, text);
    await page.getByRole("button", { name: "Rückgängig" }).first().click();
    go();
    await takesInput(page);

    await expect.poll(() => knownPictures(other)).toBe(1);
    await other.bringToFront();
    await save(other);
    const stored = await storedText(other, fileId);
    expect(stored).toMatch(BOTH);
    // In der Tabelle ersetzt das Eingefügte die Zelle.
    if (kind === "Dokument") expect(stored).toContain("Vorher");
    expect(await storedMedia(other, fileId)).toHaveLength(1);
    await other.context().close();
  });
}

// In der Präsentation sind die eingefügten Objekte danach markiert; da nimmt die Engine nie Text an.
test("Dokument – what someone types meanwhile in a shared document follows the pasted content", async ({
  page,
  browser,
}, testInfo) => {
  const { kind, text } = EDITORS[0];
  await openNew(page, testInfo, kind);
  const fileId = openFileId(page);
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const go = await pasteAndHold(page, text);
  await page.keyboard.type("Getippt");
  go();
  // Wie sonst: die Taste, dann der Text, erst wenn die Engine wieder etwas annimmt (held-input.ts).
  const inOrder = /Davor[\s\S]*Danach[\s\S]*Getippt/;
  await expect(inserting(page)).toHaveCount(0, { timeout: 20_000 });
  await save(page);
  expect(await storedText(page, fileId)).toMatch(inOrder);

  await expect.poll(() => knownPictures(other)).toBe(1);
  await other.bringToFront();
  await save(other);
  expect(await storedText(other, fileId)).toMatch(inOrder);
  await other.context().close();
});

test("Präsentation – a paste whose lock another person got first is taken back for everyone", async ({
  page,
  browser,
}, testInfo) => {
  const relay = { denies: false, denied: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((data) => {
      const message = String(data);
      if (!relay.denies || !message.includes("getLock")) return socket.send(data);
      relay.denied += 1;
      // Wie die Antwort des Relays, wenn die Sperre schon jemand anderem gehört (session.ts getLock).
      socket.send(message.replace(/(\\?"user\\?":\s*\\?")[^"\\]+/g, "$1andere"));
    });
  });
  const { kind, text } = EDITORS[1];
  await openNew(page, testInfo, kind);
  // Allein nimmt die Engine nichts zurück.
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await frame(page).click({ position: text });
  await page.keyboard.type("Vorher");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert", { timeout: 20_000 });
  relay.denies = true;
  const go = await pasteAndHold(page, text);
  await expect.poll(() => relay.denied).toBeGreaterThan(0);
  go();
  await takesInput(page);
  await expect(inserting(page)).toHaveCount(0);
  await save(page);
  // Stünde es noch da, hätte es nur diese Person: Gesendet wird es nicht.
  const stored = await storedText(page, openFileId(page));
  expect(stored).toContain("Vorher");
  expect(stored).not.toMatch(BOTH);
  await other.context().close();
});

test("Dokument – the browser's back button meanwhile does not lose the pasted content", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, "Dokument");
  const fileId = openFileId(page);
  const go = await pasteAndHold(page, EDITORS[0].text);
  await page.evaluate(() => history.back());
  const leaving = page.getByRole("status").filter({ hasText: "danach schließt sich das Dokument" });
  await expect(leaving).toBeVisible({ timeout: 1_000 });
  go();
  await expect(frame(page)).toHaveCount(0);
  await expect.poll(() => storedText(page, fileId)).toMatch(BOTH);
});

for (const stored of [true, false])
  test(`Dokument – going back twice meanwhile keeps address and page together, ${stored ? "stored" : "not stored"}`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, "Dokument");
    const editorPath = new URL(page.url()).pathname;
    if (!stored)
      await page.route("**/api/files/*/content", (route) =>
        route.request().method() === "PUT" ? route.abort() : route.continue(),
      );
    const go = await pasteAndHold(page, EDITORS[0].text);
    for (const _ of [1, 2]) {
      await page.evaluate(() => history.back());
      await page.waitForTimeout(200);
    }
    const isSave = (request: Request) => request.method() === "PUT" && request.url().endsWith("/content");
    const answered = stored
      ? page.waitForEvent("requestfinished", isSave)
      : page.waitForEvent("requestfailed", isSave);
    go();
    await answered;
    await expect(frame(page)).toHaveCount(stored ? 0 : 1);
    await page.waitForTimeout(1000);
    if (stored) expect(new URL(page.url()).pathname).toMatch(/^\/folders\//);
    else {
      expect(new URL(page.url()).pathname).toBe(editorPath);
      await expect(frame(page)).toBeVisible();
      await expect(page.getByTestId("editor-status")).toContainText("Nicht gespeichert");
    }
  });

test("Tabelle – a connection lost meanwhile does not lose the pasted text", async ({ page }, testInfo) => {
  const links: WebSocketRoute[] = [];
  const net = { down: false };
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    if (net.down) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  await openNew(page, testInfo, "Tabelle");
  const go = await pasteAndHold(page, EDITORS[2].text, "abort");
  const status = page.getByTestId("editor-status");
  net.down = true;
  await links.at(-1)?.close();
  await expect(status).toHaveAttribute("data-connected", "false");
  go();
  await expect(page.getByTestId("editor-notice")).toContainText("Das Bild konnte nicht eingefügt werden");
  net.down = false;
  await expect(status).toHaveAttribute("data-connected", "true", { timeout: 20_000 });
  await takesInput(page);
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(() => storedText(page, openFileId(page))).toMatch(BOTH);
});
