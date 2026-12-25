import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openOwnFolder,
  signUp,
  upload,
} from "./app";
import { violations } from "./axe";
import { engineFrame } from "./engine-failure";
import { goTo } from "./sheet";
import { test } from "./test";

const buffer = readFileSync(join(import.meta.dirname, "../test-files/hello.docx"));
const LONG_NAME = "Protokoll der Besprechung vom Dezember.docx";

/** Das Dokument mit langem Namen, offen im Editor; `links` sind seine Verbindungen zum Relay. */
const openLongName = async (
  browser: Browser,
  testInfo: import("@playwright/test").TestInfo,
  locale: string,
) => {
  const context = await browser.newContext({ locale, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = collectErrors(page);
  const relay = { links: [] as WebSocketRoute[], gone: false, moved: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (relay.gone) return void socket.close();
    const server = socket.connectToServer();
    relay.links.push(socket);
    server.onMessage((data) => {
      const message = JSON.parse(String(data));
      // Eine andere Version als vorher: Die Sitzung geht nicht weiter (collaboration.spec.ts, #288).
      const moved = relay.moved && message.type === "schreibzeug:session";
      socket.send(moved ? JSON.stringify({ ...message, baseVersion: message.baseVersion + 1 }) : data);
    });
  });
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name: LONG_NAME, mimeType: "application/octet-stream", buffer });
  await page.getByRole("link", { name: LONG_NAME, exact: true }).click();
  await expectEditorReady(page, errors);
  return { page, relay };
};

/** Speichern erreicht den Server nicht; gibt zurück, womit es wieder geht. */
const breakSaving = async (page: Page) => {
  await page.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  return () => page.unroute("**/content");
};

const saveButton = (page: Page) => page.getByRole("button", { name: /^(Speichern|Save)$/ });

/** Jede Zeile des Textes liegt im Fenster, und nichts darum schneidet sie ab. */
const expectReadable = async (text: Locator) => {
  await expect(text).toBeInViewport({ ratio: 1 });
  expect(
    await text.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = element.getBoundingClientRect();
      return [...range.getClientRects()].every(
        ({ left, right, top, bottom }) =>
          left >= box.left - 1 && right <= box.right + 1 && top >= box.top - 1 && bottom <= box.bottom + 1,
      );
    }),
  ).toBe(true);
};

/** Die Ansage, noch leer: Ein Screenreader liest nur, was in eine schon vorhandene Zeile kommt. */
const emptyAnnouncement = async (page: Page) => {
  const line = page.getByTestId("save-notice");
  await expect(line).toHaveRole("status");
  await expect(line).toHaveText("");
  const element = await line.elementHandle();
  if (!element) throw new Error("Die Zeile für Ansagen fehlt.");
  return { line, stillThere: () => element.evaluate((node) => node.isConnected) };
};

const REASONS = {
  "de-DE": "Nicht gespeichert: Der Server ist nicht erreichbar.",
  "en-US": "Not saved: The server cannot be reached.",
};

for (const [locale, reason] of Object.entries(REASONS)) {
  test(`a failed save is told and readable in full on a phone (${locale})`, async ({ browser }, testInfo) => {
    const { page } = await openLongName(browser, testInfo, locale);
    const { line, stillThere } = await emptyAnnouncement(page);
    const mend = await breakSaving(page);
    await saveButton(page).click();
    await expect(line).toHaveText(reason);
    expect(await stillThere()).toBe(true);
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 700 });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectReadable(line);
        expect(await violations(page, "header")).toEqual([]);
      }
    }
    await mend();
    await saveButton(page).click();
    await expect(line).toHaveText("");
    expect(await stillThere()).toBe(true);
    await page.context().close();
  });
}

test("a lost connection is told, saving on its own is not", async ({ browser }, testInfo) => {
  const { page, relay } = await openLongName(browser, testInfo, "de-DE");
  const { line, stillThere } = await emptyAnnouncement(page);
  const told = await line.evaluateHandle((element) => {
    const texts: string[] = [];
    new MutationObserver(() => texts.push(element.textContent ?? "")).observe(element, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return texts;
  });
  const status = page.getByTestId("editor-status");
  const stored = page.waitForResponse((reply) => reply.request().method() === "PUT" && reply.ok());
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 } });
  await page.keyboard.type("Hallo");
  await stored;
  await expect(status).toHaveText("Gespeichert");
  expect(await told.jsonValue()).toEqual([]);

  relay.gone = true;
  await relay.links.at(-1)?.close();
  await expect(line).toHaveText("Verbindung unterbrochen, verbindet neu …");
  relay.gone = false;
  relay.moved = true;
  await expect(line).toHaveText("Seite neu laden: Bearbeiten beendet", { timeout: 30_000 });
  // Die Statuszeile sagt nur, was zu tun ist.
  await page.setViewportSize({ width: 360, height: 700 });
  await expect(line).toHaveText("Seite neu laden: Bearbeiten beendet");
  expect(await stillThere()).toBe(true);
  await page.context().close();
});

/** So viel vom Namen bleibt neben der Statuszeile stehen: „Protokoll“. */
const NAME_START = 72;

test("the start of the file's name stays beside every status", async ({ browser }, testInfo) => {
  const { page, relay } = await openLongName(browser, testInfo, "de-DE");
  const status = page.getByTestId("editor-status");
  const expectNameBeside = async (state: string) => {
    for (const width of [640, 680, 720, 768, 860, 1023, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      const box = await page.getByLabel("Dateiname").boundingBox();
      expect.soft(box?.width, `${state}, ${width} px`).toBeGreaterThanOrEqual(NAME_START);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  };
  await expect(status).toHaveText("Gespeichert");
  await expectNameBeside("gespeichert");

  const mend = await breakSaving(page);
  await saveButton(page).click();
  await expect(status).toContainText("Nicht gespeichert");
  await expectNameBeside("nicht gespeichert");
  await mend();
  await saveButton(page).click();
  await expect(status).toHaveText("Gespeichert");

  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 } });
  await page.keyboard.type("Hallo");
  await expect(status).toHaveText("Noch nicht gespeichert");
  await expectNameBeside("offene Änderungen");
  await expect(status).toHaveText("Gespeichert", { timeout: 15_000 });

  relay.gone = true;
  await relay.links.at(-1)?.close();
  await expect(status).toHaveAttribute("data-connected", "false");
  await expectNameBeside("getrennt");
  relay.gone = false;
  relay.moved = true;
  await expect(status).toContainText("Seite neu laden", { timeout: 30_000 });
  await expectNameBeside("beendet");
  await page.context().close();
});

/** Wie weit die Zeichenfläche der Engine über den unteren Rand ihres Rahmens ragt; negativ, wenn sie davor endet. */
const canvasOverlap = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const bottoms = [...document.querySelectorAll("canvas")].map(
      (canvas) => canvas.getBoundingClientRect().bottom,
    );
    return Math.round(Math.max(...bottoms) - window.innerHeight);
  });

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
  test(`the document keeps filling its frame when a failed save comes and goes (${name})`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", name), name);
    await openDocument(page, name, errors);
    // Die Präsentation rundet ihre Bereiche, ihr unterster ragt immer bis zu einem Pixel hinaus.
    const fills = () => expect.poll(async () => Math.abs(await canvasOverlap(page))).toBeLessThanOrEqual(1);
    await fills();
    const line = page.getByTestId("save-notice");
    const mend = await breakSaving(page);
    await saveButton(page).click();
    await expect(line).toHaveText(REASONS["de-DE"]);
    // Sonst steht unter dem Rand, was jemand am Ende der Seite tippt.
    await fills();
    await mend();
    await saveButton(page).click();
    await expect(line).toHaveText("");
    await fills();
  });
}

test("a save that fails after its change was undone leaves no error behind", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Haushalt");
  await expectEditorReady(page, errors);
  const answer = Promise.withResolvers<void>();
  await page.route("**/content", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await answer.promise;
    await route.abort();
  });
  const uploading = page.waitForRequest((request) => request.method() === "PUT");
  await goTo(page, "A1");
  await page.keyboard.type("Weg");
  await page.keyboard.press("Enter");
  const failed = page.waitForEvent("requestfailed", (request) => request.method() === "PUT");
  await uploading;
  const status = page.getByTestId("editor-status");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(status).toHaveAttribute("data-modified", "false");
  await expect(status).toHaveText("Speichert …");
  answer.resolve();
  await failed;
  await expect(status).toHaveText("Gespeichert");
  await expect(page.getByTestId("save-notice")).toHaveText("");
});

/** Der Zoom der Folie in der Engine (slide/Drawing/HtmlPage.js), in Prozent; nur für Tests. */
const slideZoom = async (page: Page, set?: number) =>
  (await engineFrame(page)).evaluate((percent) => {
    type SlideApi = { zoom: (value: number) => void; WordControl: { m_nZoomValue: number } };
    const { editor } = window as unknown as { editor: SlideApi };
    if (percent) editor.zoom(percent);
    return editor.WordControl.m_nZoomValue;
  }, set);

test("a failed save keeps the zoom of the slide", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const height = async () => (await page.getByTestId("engine-frame").boundingBox())?.height ?? 0;
  const before = await height();
  const fitted = await slideZoom(page);
  expect(await slideZoom(page, 200)).toBe(200);
  await breakSaving(page);
  await saveButton(page).click();
  await expect(page.getByTestId("save-notice")).toHaveText(REASONS["de-DE"]);
  await expect.poll(height).toBeLessThan(before);
  // Die Engine misst ihren Rahmen erst im nächsten Bild danach.
  await page.waitForTimeout(500);
  expect(await slideZoom(page)).toBe(200);
  expect(fitted).toBeLessThan(200);
});
