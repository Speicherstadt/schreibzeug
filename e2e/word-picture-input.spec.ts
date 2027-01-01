import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
  upload,
} from "./app";
import { allowClipboard, copyHtml, copyPicture } from "./pasted-pictures";
import { solidPng } from "./png";
import { test } from "./test";

/** Text aus einer Eingabemethode oder der Zwischenablage, während ein Bild ausgewählt ist (word-picture.ts, #535). */

const frame = (page: Page) => page.getByTestId("engine-frame");
const SECOND = "Zweiter Absatz mit kursivem Text.";

type WordWindow = {
  editor: {
    WordControl: {
      m_oLogicDocument: {
        Content: unknown[];
        DrawingObjects: { selectedObjects: unknown[] };
        GetAllDrawingObjects(): unknown[];
      };
    };
  };
};
/** Was die Engine gerade hat: ausgewählte Bilder, alle Bilder, Absätze. */
const engineCounts = (page: Page) =>
  frame(page)
    .contentFrame()
    .locator("body")
    .evaluate(() => {
      const document = (window as unknown as WordWindow).editor.WordControl.m_oLogicDocument;
      return {
        selected: document.DrawingObjects.selectedObjects.length,
        pictures: document.GetAllDrawingObjects().length,
        paragraphs: document.Content.length,
      };
    });
const selectedPictures = async (page: Page) => (await engineCounts(page)).selected;

const HELLO = join(import.meta.dirname, "../test-files/hello.docx");

/** hello.docx, am Ende des ersten Absatzes ein Bild, das nach dem Einfügen ausgewählt ist. */
const openWithPicture = async (page: Page, testInfo: TestInfo, path = HELLO): Promise<string> => {
  await allowClipboard(page.context());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await frame(page).click({ position: { x: 640, y: 210 } });
  await insertImageFromMenu(page, solidPng(80, 40, [20, 90, 200]));
  await expect.poll(() => selectedPictures(page)).toBe(1);
  return openFileId(page);
};

/** hello.docx schreibgeschützt, nur der erste Absatz ist für alle freigegeben (`w:documentProtection`, `w:permStart`). */
const protectedHello = (testInfo: TestInfo): string => {
  const parts = unzipSync(new Uint8Array(readFileSync(HELLO)));
  const change = (name: string, from: string, to: string) => {
    parts[name] = strToU8(strFromU8(parts[name] as Uint8Array).replace(from, () => to));
  };
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  parts["word/settings.xml"] = strToU8(
    `<w:settings xmlns:w="${word}"><w:documentProtection w:edit="readOnly" w:enforcement="1"/></w:settings>`,
  );
  change(
    "[Content_Types].xml",
    "</Types>",
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
  );
  change(
    "word/_rels/document.xml.rels",
    "</Relationships>",
    '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
  );
  change("word/document.xml", "<w:p>", '<w:p><w:permStart w:id="1" w:edGrp="everyone"/>');
  change("word/document.xml", "</w:p>", '<w:permEnd w:id="1"/></w:p>');
  const path = testInfo.outputPath("hello.docx");
  writeFileSync(path, zipSync(parts));
  return path;
};

/** Die Absätze der gespeicherten Datei, ein Bild als [Bild]. */
const storedParagraphs = async (page: Page, fileId: string): Promise<string[]> => {
  await save(page);
  return (await storedXml(page, fileId))
    .replace(/<w:drawing>.*?<\/w:drawing>/gs, "[Bild]")
    .split("</w:p>")
    .slice(0, -1)
    .map((paragraph) => paragraph.replace(/<[^>]+>/g, ""));
};

/** Ein Wort einer Eingabemethode; mit `from` setzt es sich erst aus etwas anderem zusammen, wie bei ´ und e. */
const compose = async (page: Page, from: string, text: string) => {
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", {
    text: from,
    selectionStart: from.length,
    selectionEnd: from.length,
  });
  await input.send("Input.insertText", { text });
};

const paste = async (page: Page, copy: () => Promise<unknown>) => {
  await page.bringToFront();
  await copy();
  await page.keyboard.press("Control+v");
};
const copyText = (page: Page, text: string) =>
  page.evaluate((value) => navigator.clipboard.writeText(value), text);

for (const [name, write] of [
  ["a word of an input method", (page: Page) => compose(page, "ni", "neu")],
  ["a letter of a dead key", (page: Page) => compose(page, "´", "é")],
  ["text pasted", (page: Page) => paste(page, () => copyText(page, "neu"))],
] as const)
  test(`${name} after inserting a picture comes behind it, and so does what follows`, async ({
    page,
  }, testInfo) => {
    const fileId = await openWithPicture(page, testInfo);
    await write(page);
    await expect.poll(() => selectedPictures(page)).toBe(0);
    await page.keyboard.type("XY");
    const text = name.includes("dead key") ? "é" : "neu";
    expect(await storedParagraphs(page, fileId)).toEqual([`Hallo Schreibzeug[Bild]${text}XY`, SECOND]);
  });

test("a paragraph pasted leaves the picture where it is, and what follows comes after it", async ({
  page,
}, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await paste(page, () => copyHtml(page, "<p><b>neu</b></p>"));
  await expect.poll(async () => (await engineCounts(page)).paragraphs).toBe(3);
  await page.keyboard.type("XY");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]neu", "XY", SECOND]);
});

test("a paragraph pasted behind a picture leaves the cursor after it", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await expect.poll(() => selectedPictures(page)).toBe(0);
  await paste(page, () => copyHtml(page, "<p><b>neu</b></p>"));
  await expect.poll(async () => (await engineCounts(page)).paragraphs).toBe(3);
  await page.keyboard.type("XY");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]neu", "XY", SECOND]);
});

test("text dragged in goes where it is dropped, not to the picture selected", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const mouse = await page.context().newCDPSession(page);
  const data = { items: [{ mimeType: "text/plain", data: "neu" }], dragOperationsMask: 1 };
  // Rechts neben dem zweiten Absatz: Der Text kommt an dessen Ende.
  for (const type of ["dragEnter", "dragOver", "drop"] as const)
    await mouse.send("Input.dispatchDragEvent", { type, x: box.x + 860, y: box.y + 280, data });
  await expect
    .poll(() => storedParagraphs(page, fileId))
    .toEqual(["Hallo Schreibzeug[Bild]", `${SECOND}neu`]);
});

test("a picture pasted stands beside the one selected and is selected itself", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await paste(page, () => copyPicture(page));
  await expect.poll(async () => (await engineCounts(page)).pictures).toBe(2);
  await expect.poll(() => selectedPictures(page)).toBe(1);
  await page.keyboard.type("XY");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild][Bild]XY", SECOND]);
});

test("a picture pasted into an endnote is selected", async ({ page }, testInfo) => {
  await openWithPicture(page, testInfo);
  await page.keyboard.press("Control+End");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Endnote/ }).click();
  await page.keyboard.type("Quelle");
  await expect.poll(() => selectedPictures(page)).toBe(0);
  await paste(page, () => copyPicture(page));
  await expect.poll(() => selectedPictures(page)).toBe(1);
});

test("pasting where nothing may be changed leaves the picture selected", async ({ page }, testInfo) => {
  await openWithPicture(page, testInfo);
  // Wie document.ts für jemanden, der nur ansehen darf.
  const isLeft = await frame(page)
    .contentFrame()
    .locator("body")
    .evaluate(() => {
      type Viewing = {
        asc_setViewMode(isViewMode: boolean): void;
        asc_PasteData(format: number, text: string): void;
        WordControl: { m_oLogicDocument: { IsDrawingSelected(): boolean } };
      };
      const { editor, AscCommon } = window as unknown as {
        editor: Viewing;
        AscCommon: { c_oAscClipboardDataFormat: { Text: number } };
      };
      editor.asc_setViewMode(true);
      editor.asc_PasteData(AscCommon.c_oAscClipboardDataFormat.Text, "neu");
      return !editor.WordControl.m_oLogicDocument.IsDrawingSelected();
    });
  expect(isLeft).toBe(false);
});

test("typing on a picture goes on where a protected document may be changed", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo, protectedHello(testInfo));
  await page.keyboard.type("XY");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]XY", SECOND]);
});

test("a word of an input method on a picture clicked comes behind it", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await page.keyboard.press("Control+End");
  await expect.poll(() => selectedPictures(page)).toBe(0);
  await frame(page).click({ position: { x: 400, y: 218 } });
  await expect.poll(() => selectedPictures(page)).toBe(1);
  await compose(page, "ni", "neu");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]neu", SECOND]);
});

test("undo takes back only the text", async ({ page }, testInfo) => {
  const fileId = await openWithPicture(page, testInfo);
  await compose(page, "ni", "neu");
  await page.keyboard.press("Control+z");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]", SECOND]);
  await paste(page, () => copyText(page, "neu"));
  await page.keyboard.press("Control+z");
  expect(await storedParagraphs(page, fileId)).toEqual(["Hallo Schreibzeug[Bild]", SECOND]);
});
