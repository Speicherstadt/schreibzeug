import { join } from "node:path";
import type { Browser, Page, TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  signIn,
  upload,
} from "./app";
import { engineFrame } from "./engine-failure";

/** Zwei Personen in einem Textdokument, für mehrere Specs. */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/**
 * Die Absätze in der Engine einer Seite (word/Editor/Paragraph.js GetText), ohne das Leerzeichen am
 * Ende, das sie beim Einfügen manchmal setzt; nur für Tests.
 */
export const paragraphs = async (page: Page): Promise<string[]> =>
  (await engineFrame(page)).evaluate(() => {
    type Logic = { Content: { GetText(): string }[] };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    return editor.WordControl.m_oLogicDocument.Content.map((each) => each.GetText().trimEnd());
  });

export const openAs = async (
  browser: Browser,
  url: string,
  testInfo: TestInfo,
  prepare?: (page: Page) => Promise<unknown>,
) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await prepare?.(page);
  await signIn(page, credentialsFor(testInfo));
  await page.goto(url);
  await expectEditorReady(page, collectErrors(page));
  return page;
};

/** Zwei Personen in hello.docx, Annas Cursor am Anfang, Bens am Ende; `prepareBen` läuft, bevor Ben öffnet. */
export const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  prepareBen?: (ben: Page) => Promise<unknown>,
) => {
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo, prepareBen);
  for (const [who, key] of [
    [ben, "Control+End"],
    [page, "Control+Home"],
  ] as const) {
    await who.bringToFront();
    await who.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await who.keyboard.press(key);
  }
  return { ben, fileId: openFileId(page) };
};

/** Eine langsame Verbindung: Was das Relay dieser Seite antwortet, kommt eine halbe Sekunde später. */
export const slowRelay = (page: Page) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => setTimeout(() => socket.send(message), 500));
  });

/** Eine langsame Leitung in beide Richtungen: Jede Nachricht kommt so viele Millisekunden später an. */
export const slowBothWays = (delayMs: number) => (page: Page) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => setTimeout(() => server.send(message), delayMs));
    server.onMessage((message) => setTimeout(() => socket.send(message), delayMs));
  });

/** Hält Nachrichten zwischen dieser Seite und dem Relay je nach Art zurück, bis `release` sie freigibt. */
export const holdMessages = async (page: Page) => {
  const held = new Map<string, (() => void)[]>();
  const seen: string[] = [];
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    const pass = (type: string, send: () => void, isSent = false) => {
      const waiting = held.get(type) ?? (isSent ? held.get(`sent ${type}`) : undefined);
      if (waiting) waiting.push(send);
      else send();
    };
    socket.onMessage((message) =>
      pass((JSON.parse(String(message)) as { type: string }).type, () => server.send(message), true),
    );
    server.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      seen.push(type);
      pass(type, () => socket.send(message));
    });
  });
  return {
    /** Hält Nachrichten dieser Art in beiden Richtungen an, mit „sent “ davor nur die von dieser Seite. */
    hold: (type: string) => held.set(type, []),
    waiting: (type: string) => held.get(type)?.length ?? 0,
    release: (type: string) => {
      const messages = held.get(type) ?? [];
      held.delete(type);
      for (const send of messages) send();
    },
    /** Wie oft das Relay dieser Seite so eine Nachricht geschickt hat. */
    seen: (type: string) => seen.filter((each) => each === type).length,
  };
};
