import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";
import { pagePoint } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

/** Das Relay antwortet mit 150 ms je Richtung; `cut` trennt die Verbindung, danach geht sie wieder. */
const breakableRelay = async (page: Page) => {
  const relay = { cut: () => {}, isDown: false };
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    if (relay.isDown) return void socket.close();
    const server = socket.connectToServer();
    const line = { dead: false };
    socket.onMessage((message) => void setTimeout(() => line.dead || server.send(message), 150));
    server.onMessage((message) => void setTimeout(() => line.dead || socket.send(message), 150));
    relay.cut = () => {
      line.dead = true;
      void socket.close();
      void server.close();
    };
  });
  return relay;
};

const openNew = (kind: Parameters<typeof createFile>[1]) => async (page: Page) => {
  await createFile(page, kind, "Brief");
  await expectEditorReady(page, collectErrors(page));
};
const xmlOf = (part: string) => (bytes: Uint8Array) => {
  try {
    return partXml(bytes, part);
  } catch {
    return ""; // Eine Tabelle ohne Text hat den Teil nicht.
  }
};
const typeAt = (x: number, y: number) => async (page: Page, text: string) => {
  await page.getByTestId("engine-frame").click({ position: { x, y } });
  await page.keyboard.type(text);
};

const EDITORS = {
  Text: { open: openNew("Dokument"), type: typeAt(640, 210), text: xmlOf("word/document.xml") },
  Tabelle: {
    open: openNew("Tabelle"),
    type: async (page: Page, text: string) => {
      await goTo(page, text === "Hallo" ? "A1" : "A2");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    },
    text: xmlOf("xl/sharedStrings.xml"),
  },
  Präsentation: {
    open: openNew("Präsentation"),
    type: typeAt(640, 200),
    text: xmlOf("ppt/slides/slide1.xml"),
  },
  PDF: {
    open: async (page: Page) => {
      await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
      await openDocument(page, "formular.pdf", collectErrors(page));
    },
    // In die Felder „name“ und „ort“, je verlassen: Vorher kennt die Engine den Wert nicht (pdf-typing.ts isTyping).
    type: async (page: Page, text: string) => {
      const field = await pagePoint(page, 240, text === "Hallo" ? 716 : 698);
      await page.mouse.click(field.x, field.y);
      await page.keyboard.type(text);
      const beside = await pagePoint(page, 240, 500);
      await page.mouse.click(beside.x, beside.y);
    },
    text: async (bytes: Uint8Array) => {
      const form = (await PDFDocument.load(bytes)).getForm();
      return `${form.getTextField("name").getText()} ${form.getTextField("ort").getText()}`;
    },
  },
};

for (const [name, { open, type, text }] of Object.entries(EDITORS))
  for (const [how, key] of [
    ["ohne zu speichern", null],
    ["gleich nach Strg+S", "Control+s"],
  ] as const)
    test(`${name}, reißt die Verbindung ${how} ab, steht das Getippte danach in der Datei`, async ({
      page,
    }, testInfo) => {
      const relay = await breakableRelay(page);
      await openOwnFolder(page, testInfo);
      await open(page);
      const fileId = openFileId(page);
      const stored = async () => text(await storedDocx(page, fileId));
      await type(page, "Hallo");
      await expect.poll(stored, { timeout: 30_000 }).toContain("Hallo");
      await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");

      await type(page, "Neu");
      if (key) await page.keyboard.press(key);
      await page.waitForTimeout(400);
      relay.cut();
      await expect.poll(stored, { timeout: 20_000 }).toContain("Neu");
      expect(await stored()).toContain("Hallo");
    });

test("Bens gespeicherter Rest bleibt, wenn danach auch Annas Verbindung mit Ungesendetem abreißt", async ({
  page,
  browser,
}, testInfo) => {
  // Bens Version hält mehr, als er gesendet hat; das Relay weiß es nicht (apps/server collab/last-saver.ts).
  const { Text } = EDITORS;
  const relay = await breakableRelay(page);
  await openOwnFolder(page, testInfo);
  await Text.open(page);
  const fileId = openFileId(page);
  const stored = async () => Text.text(await storedDocx(page, fileId));
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await Text.type(page, "Hallo");
  await expect.poll(stored, { timeout: 30_000 }).toContain("Hallo");
  await expect(ben.getByTestId("editor-status")).toHaveText("Gespeichert");

  const bens = await breakableRelay(ben);
  await ben.reload();
  await expectEditorReady(ben, collectErrors(ben));
  await ben.bringToFront();
  await Text.type(ben, "BENREST");
  bens.isDown = true;
  bens.cut();
  await ben.waitForTimeout(5_000);
  await ben.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(stored, { timeout: 25_000 }).toContain("BENREST");

  await page.bringToFront();
  await Text.type(page, "Neu");
  await page.waitForTimeout(300);
  relay.cut();
  await expect(page.getByTestId("editor-status")).toContainText("Nicht gespeichert", { timeout: 20_000 });
  expect(await stored()).toContain("BENREST");
});
