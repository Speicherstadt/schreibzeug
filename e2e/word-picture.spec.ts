import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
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
import { solidPng } from "./png";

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
