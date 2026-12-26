import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { collectErrors, expectEditorReady, openFileId, openOwnFolder, save, storedXml, upload } from "./app";
import { test } from "./test";

/**
 * Am Handy hat eine Tabelle Griffe über den Spalten und neben den Zeilen. Die Mobilansicht setzt die Tabelle
 * schmaler als die Seite; ins Dokument kommt trotzdem nur, was man zieht (word-mobile-table.ts, #495).
 */

test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

const cell = (text: string) =>
  `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const row = (left: string, right: string) => `<w:tr>${cell(left)}${cell(right)}</w:tr>`;

/** Eine Tabelle mit zwei Spalten zu je 4500 Zwanzigstel Punkt, darüber und darunter leere Absätze. */
const withTable = (before: number, after: number) => {
  const part = (body: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);
  const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>${row("Links", "Rechts")}${row("Unten", "Daneben")}</w:tbl>`;
  return zipSync({
    "[Content_Types].xml": part(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": part(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": part(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${"<w:p/>".repeat(before)}${table}${"<w:p/>".repeat(after)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  });
};

/** Zieht mit einem Finger von einem Punkt des Fensters zum andern. */
const drag = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => {
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number }[]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", [from]);
  for (const part of [0.25, 0.5, 0.75, 1]) {
    await send("touchMove", [{ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }]);
  }
  await send("touchEnd", []);
};

/** Die Zahlen, die das Muster in der gespeicherten Datei findet, in Zwanzigstel Punkt. */
const stored = async (page: Page, pattern: RegExp) => {
  await save(page);
  return [...(await storedXml(page, openFileId(page))).matchAll(pattern)].map(([, value]) => Number(value));
};
const COLUMN = /<w:gridCol w:w="(\d+)"/g;
const CELL = /<w:tcW w:w="(\d+)"/g;
const HEIGHT = /<w:trHeight w:val="(\d+)"/g;

const open = async (page: Page, testInfo: TestInfo, before = 2, after = 1) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("table.docx");
  await writeFile(file, withTable(before, after));
  await openOwnFolder(page, testInfo);
  await upload(page, file, "table.docx");
  await page.getByRole("link", { name: "table.docx", exact: true }).click();
  await expectEditorReady(page, errors);
};

/** Ein Tipp in die Tabelle bringt die Griffe hervor. */
const showHandles = async (page: Page) => {
  await page.touchscreen.tap(60, 133);
  await expect(page.getByTestId("engine-frame")).toBeFocused();
};

/** Wie weit die Ansicht gerollt ist; mit `to` rollt sie erst dorthin. */
const scrolled = async (page: Page, to?: number) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate((y) => {
    const { WordControl } = (
      window as unknown as {
        editor: {
          WordControl: { m_dScrollY: number; m_oScrollVerApi: { scrollToY(y: number): void } };
        };
      }
    ).editor;
    if (y !== undefined) WordControl.m_oScrollVerApi.scrollToY(y);
    return WordControl.m_dScrollY;
  }, to);
};

test("the handle over a column changes that column only", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await showHandles(page);
  await drag(page, { x: 147, y: 108 }, { x: 177, y: 108 });
  const [left = 0, right = 0] = await stored(page, COLUMN);
  // 135 Pixel war die Spalte breit, 30 kamen dazu: gut ein Fünftel.
  expect(left).toBeGreaterThan(4500 * 1.15);
  expect(left).toBeLessThan(4500 * 1.35);
  expect(Math.abs(right - 4500)).toBeLessThan(5);
  expect(await stored(page, CELL)).toEqual([left, right, left, right]);
  await page.getByRole("button", { name: "Werkzeuge" }).click();
  await page.getByRole("button", { name: "Rückgängig" }).click();
  expect(await stored(page, COLUMN)).toEqual([4500, 4500]);
});

test("the handle at the end of the table changes the last column only", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await showHandles(page);
  await drag(page, { x: 282, y: 108 }, { x: 252, y: 108 });
  const [left = 0, right = 0] = await stored(page, COLUMN);
  expect(Math.abs(left - 4500)).toBeLessThan(5);
  expect(right).toBeGreaterThan(4500 * 0.65);
  expect(right).toBeLessThan(4500 * 0.9);
});

test("the view stays where it is while a handle is dragged", async ({ page }, testInfo) => {
  await open(page, testInfo, 12, 60);
  // Zehn Absätze zu 19 Pixeln: So weit gerollt steht die Tabelle dort, wo sie sonst unter zweien steht.
  const at = await scrolled(page, 190);
  await showHandles(page);
  await drag(page, { x: 147, y: 108 }, { x: 177, y: 108 });
  expect(await scrolled(page)).toBe(at);
  const [left = 0, right = 0] = await stored(page, COLUMN);
  expect(left).toBeGreaterThan(4500 * 1.15);
  expect(Math.abs(right - 4500)).toBeLessThan(5);
});

test("the handle beside a row makes it as many times higher as on the screen", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await showHandles(page);
  // Eine Zeile mit 11 pt ist auf der Seite rund 270, auf dem Schirm 330 hoch und 20 Pixel.
  await drag(page, { x: 3, y: 143 }, { x: 3, y: 163 });
  const heights = await stored(page, HEIGHT);
  expect(heights).toHaveLength(1);
  expect(heights[0]).toBeGreaterThan(450);
  expect(heights[0]).toBeLessThan(600);
});
