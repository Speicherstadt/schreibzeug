import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { partXml } from "./docx";
import { test } from "./test";

/**
 * Stehen in der Auswahl mehrere Schriftgrößen, zeigt die Leiste keine Zahl, und die Knöpfe ändern jede
 * Größe für sich, in den Stufen der Engine. Eine einheitliche Größe ändert sich um 1 pt (#496).
 */

const size = (page: Page) => page.getByTestId("font-size");
const larger = (page: Page) => page.getByRole("button", { name: "Schrift vergrößern" });
const smaller = (page: Page) => page.getByRole("button", { name: "Schrift verkleinern" });
const undo = (page: Page) => page.getByRole("button", { name: "Rückgängig" });

const line = (text: string, points: number) => {
  const sized = `<w:rPr><w:sz w:val="${points * 2}"/></w:rPr>`;
  return `<w:p><w:pPr>${sized}</w:pPr><w:r>${sized}<w:t>${text}</w:t></w:r></w:p>`;
};

/** Zwei Absätze mit 11 pt, dazwischen eine Tabelle mit 9 pt. */
const withTable = `${line("Oben", 11)}<w:tbl><w:tblPr><w:tblW w:w="4500" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${line("Zelle", 9)}</w:tc></w:tr></w:tbl>${line("Unten", 11)}`;

const docx = (content: string) => {
  const part = (body: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);
  return zipSync({
    "[Content_Types].xml": part(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": part(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": part(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  });
};

/** Die Schriftgrade der Zeilen in der gespeicherten Datei, in Punkt. */
const storedSizes = async (page: Page) => {
  await save(page);
  const xml = await storedXml(page, openFileId(page));
  // Hinter jeden Text setzt die Engine einen leeren Lauf; er zählt nicht.
  return [...xml.matchAll(/<w:r><w:rPr>((?:(?!<\/w:rPr>).)*)<\/w:rPr><w:t/g)].map(
    ([, properties]) => Number(/<w:sz w:val="(\d+)"/.exec(properties ?? "")?.[1]) / 2,
  );
};

const open = async (page: Page, testInfo: TestInfo, content = line("Klein", 11) + line("Gross", 20)) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("sizes.docx");
  await writeFile(file, docx(content));
  await openOwnFolder(page, testInfo);
  await upload(page, file, "sizes.docx");
  await page.getByRole("link", { name: "sizes.docx", exact: true }).click();
  await expectEditorReady(page, errors);
};

const largerAndSmaller = async (page: Page) => {
  await expect(size(page)).toHaveText("11");
  await page.keyboard.press("Control+a");
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  await expect(size(page)).toHaveText("–");
  expect(await storedSizes(page)).toEqual([12, 22]);
  await undo(page).click();
  expect(await storedSizes(page)).toEqual([11, 20]);
  await smaller(page).click();
  expect(await storedSizes(page)).toEqual([10, 18]);
};

test("a text with several sizes keeps them apart when it gets larger or smaller", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  await page
    .locator("iframe")
    .first()
    .click({ position: { x: 260, y: 160 } });
  await largerAndSmaller(page);
});

test("a table selected with the text around it keeps its size apart, however often", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, withTable);
  await page
    .locator("iframe")
    .first()
    .click({ position: { x: 260, y: 160 } });
  await page.keyboard.press("Control+a");
  // Nach dem ersten Klick meldet die Engine nur noch den Text um die Tabelle.
  await larger(page).click();
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await storedSizes(page)).toEqual([14, 11, 14]);
});

test("one size still changes by 1 pt, also after several were selected", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await page
    .locator("iframe")
    .first()
    .click({ position: { x: 260, y: 160 } });
  await page.keyboard.press("Control+a");
  await expect(size(page)).toHaveText("–");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Home");
  await expect(size(page)).toHaveText("20");
  await larger(page).click();
  await expect(size(page)).toHaveText("21");
  expect(await storedSizes(page)).toEqual([11, 21]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("a text with several sizes keeps them apart in the mobile view", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    await page
      .locator("iframe")
      .first()
      .click({ position: { x: 60, y: 40 } });
    await largerAndSmaller(page);
  });
});

/** Die Schriftgrade von Titel und Untertitel in der gespeicherten Datei, in Punkt; ohne eigene Größe null. */
const slideSizes = async (page: Page) => {
  await save(page);
  const xml = partXml(await storedDocx(page, openFileId(page)), "ppt/slides/slide1.xml");
  return [...xml.matchAll(/<a:r>\s*<a:rPr([^>]*)>/g)].map(([, attributes]) => {
    const hundredths = / sz="(\d+)"/.exec(attributes ?? "")?.[1];
    return hundredths ? Number(hundredths) / 100 : null;
  });
};

test("a title and a subtitle keep their sizes apart", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/vortrag.pptx", "vortrag.pptx");
  await page.getByRole("link", { name: "vortrag.pptx", exact: true }).click();
  await expectEditorReady(page, errors);
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const middle = 260 + (box.width - 260) / 2;

  await frame.click({ position: { x: middle, y: box.height * 0.4 } });
  await expect(size(page)).toHaveText("60");
  // Ein Klick auf die leere Folie verlässt den Titel; danach wählt Strg+A Titel und Untertitel aus.
  await frame.click({ position: { x: middle, y: box.height * 0.15 } });
  await page.keyboard.press("Control+a");
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await slideSizes(page)).toEqual([72, 26]);
  await undo(page).click();
  // Beide haben wieder die Größe ihrer Vorlage.
  expect(await slideSizes(page)).toEqual([null, null]);
  await smaller(page).click();
  expect(await slideSizes(page)).toEqual([48, 22]);
});
