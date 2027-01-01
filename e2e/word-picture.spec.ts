import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  storedXml,
  upload,
} from "./app";
import { solidPng } from "./png";
import { test } from "./test";

/** Tippen neben einem ausgewählten Bild: Die Engine verschluckte das erste Zeichen (#372). */

const frame = (page: Page) => page.getByTestId("engine-frame");

/** hello.docx im Editor, am Ende des ersten Absatzes ein Bild, das die Engine ausgewählt lässt. */
const openWithPicture = async (page: Page, testInfo: TestInfo): Promise<string> => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await frame(page).click({ position: { x: 640, y: 210 } });
  await insertImageFromMenu(page, solidPng(80, 40, [20, 90, 200]));
  await expect.poll(() => selectedPictures(page)).toBe(1);
  return openFileId(page);
};

type WordWindow = {
  editor: { WordControl: { m_oLogicDocument: { DrawingObjects: { selectedObjects: unknown[] } } } };
};
const selectedPictures = (page: Page): Promise<number> =>
  frame(page)
    .contentFrame()
    .locator("body")
    .evaluate(
      () =>
        (window as unknown as WordWindow).editor.WordControl.m_oLogicDocument.DrawingObjects.selectedObjects
          .length,
    );

/** Die Absätze der gespeicherten Datei, ein Bild als [Bild], ein Zeilen- oder Seitenumbruch als [Umbruch]. */
const storedParagraphs = async (page: Page, fileId: string): Promise<string[]> => {
  await save(page);
  return (await storedXml(page, fileId))
    .replace(/<w:drawing>.*?<\/w:drawing>/gs, "[Bild]")
    .replace(/<w:br\b[^>]*>/g, "[Umbruch]")
    .split("</w:p>")
    .slice(0, -1)
    .map((paragraph) => paragraph.replace(/<[^>]+>/g, ""));
};

const SECOND = "Zweiter Absatz mit kursivem Text.";

test("typing after inserting a picture goes on behind it", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.type("Neu");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]Neu", SECOND]);
});

test("undoing what was typed after a picture leaves the picture", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.type("Neu");
  await page.keyboard.press("Control+z");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]", SECOND]);
});

test("Enter after inserting a picture starts the paragraph below it", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Neu");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]", "Neu", SECOND]);
});

test("a line break after inserting a picture comes behind it", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Control+Shift+Space");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild][Umbruch]Neu\u00a0", SECOND]);
});

test("typing on a picture clicked keeps every letter, and Delete still deletes it", async ({
  page,
}, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  const clickPicture = async () => {
    await page.keyboard.press("Control+End");
    await expect.poll(() => selectedPictures(page)).toBe(0);
    await frame(page).click({ position: { x: 400, y: 218 } });
    await expect.poll(() => selectedPictures(page)).toBe(1);
  };
  await clickPicture();
  await page.keyboard.type("Neu");
  await clickPicture();
  await page.keyboard.press("Delete");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo SchreibzeugNeu", SECOND]);
});

test("typing after a picture in a text box stays in the text box", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await frame(page).click({ position: { x: 640, y: 210 } });
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Textfeld", exact: true }).click();
  await page.keyboard.type("Im Feld");
  await insertImageFromMenu(page, solidPng(80, 40, [20, 90, 200]));
  await expect.poll(() => selectedPictures(page)).toBe(1);
  await page.keyboard.type("Neu");
  await save(page);
  const xml = await storedXml(page, openFileId(page));
  const [, box = ""] = xml.match(/<w:txbxContent>(.*?)<\/w:txbxContent>/s) ?? [];
  expect([...box.matchAll(/<w:t[ >][^<]*/g)].map(([text]) => text.replace(/^.*>/, ""))).toEqual([
    "Im Feld",
    "Neu",
  ]);
});

/** Eine zweite Person im selben Dokument; `hold` hält an, was sie schickt, nur nicht die Bitte um Sperren. */
const openTogether = async (browser: Browser, url: string, testInfo: TestInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const held: (() => void)[] = [];
  const line = { isSlow: false };
  await context.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (line.isSlow && !String(message).includes("getLock")) held.push(() => server.send(message));
      else server.send(message);
    });
  });
  const ben = await context.newPage();
  await signIn(ben, credentialsFor(testInfo));
  await ben.goto(url);
  await expectEditorReady(ben, collectErrors(ben));
  const hold = () => {
    line.isSlow = true;
  };
  const release = () => {
    line.isSlow = false;
    for (const send of held.splice(0)) send();
  };
  return { ben, hold, release };
};

/** word/Editor/Document.js: Absätze mit Umbrüchen; ob jemand anderes den ersten gesperrt hat. */
const engineState = (page: Page): Promise<{ texts: string[]; isLocked: boolean }> =>
  frame(page)
    .contentFrame()
    .locator("body")
    .evaluate(() => {
      type Paragraph = { GetText(): string; Lock: { Is_Locked(): boolean } };
      const { editor } = window as unknown as {
        editor: { WordControl: { m_oLogicDocument: { Content: Paragraph[] } } };
      };
      const { Content } = editor.WordControl.m_oLogicDocument;
      return {
        texts: Content.map((paragraph) => paragraph.GetText().replace(/\r?\n$/, "")),
        isLocked: Content[0]?.Lock.Is_Locked() ?? false,
      };
    });

test("a line break after a picture reaches the other person", async ({ page, browser }, testInfo) => {
  await openWithPicture(page, testInfo);
  const { ben } = await openTogether(browser, page.url(), testInfo);
  await page.bringToFront();
  await page.keyboard.press("Shift+Enter");
  await expect.poll(async () => (await engineState(ben)).texts).toEqual(["Hallo Schreibzeug\r", SECOND]);
  expect((await engineState(page)).texts).toEqual(["Hallo Schreibzeug\r", SECOND]);
});

const press = (key: string) => (page: Page) => page.keyboard.press(key);
const compose = async (page: Page) => {
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await input.send("Input.insertText", { text: "neu" });
};
const pasteText = async (page: Page) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("neu"));
  await page.keyboard.press("Control+v");
};

for (const [name, write] of [
  ["Shift+Enter", press("Shift+Enter")],
  ["Control+Shift+Space", press("Control+Shift+Space")],
  ["An input method", compose],
  ["Pasting", pasteText],
] as const) {
  test(`${name} on a picture leaves a paragraph alone that someone else has locked`, async ({
    page,
    browser,
  }, testInfo) => {
    await openWithPicture(page, testInfo);
    const { ben, hold, release } = await openTogether(browser, page.url(), testInfo);
    await frame(ben).click({ position: { x: 640, y: 210 } });
    await ben.keyboard.press("Control+Home");
    hold();
    await ben.keyboard.press("Enter");
    await expect.poll(async () => (await engineState(page)).isLocked, { intervals: [50] }).toBe(true);
    await page.bringToFront();
    expect(await selectedPictures(page)).toBe(1);
    await write(page);
    expect((await engineState(page)).texts).toEqual(["Hallo Schreibzeug", SECOND]);
    release();
    await expect.poll(async () => (await engineState(page)).texts).toEqual(["", "Hallo Schreibzeug", SECOND]);
  });
}
