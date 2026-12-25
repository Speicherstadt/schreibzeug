import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
  upload,
} from "./app";
import { test } from "./test";

/**
 * Tabellen und Inhaltsverzeichnis ändert die Mobilansicht auf den Seiten und kommt dann zurück
 * (word-mobile-view.ts changeOnPages). Dabei geht nichts verloren: Bildlauf, Zoom, Größe des Textes, Seitenzahlen (#418).
 */

const HELLO = join(import.meta.dirname, "../test-files/hello.docx");
const PHONE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const paragraph = (text: string, properties = "") =>
  `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const HEADING = '<w:outlineLvl w:val="0"/>';
const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/** hello.docx mit anderem Text. */
const docx = (body: string) => {
  const parts = unzipSync(readFileSync(HELLO));
  const section = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return zipSync({ ...parts, "word/document.xml": section });
};

const open = async (page: Page, testInfo: TestInfo, content: Uint8Array) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const file = testInfo.outputPath("probe.docx");
  await writeFile(file, content);
  await upload(page, file, "probe.docx");
  await page.getByRole("link", { name: "probe.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Werkzeuge" }).click();
};

type Run = { Get_CompiledPr?(copy: boolean): { FontSize: number }; Content: Run[] };
type Paragraph = {
  Content: Run[];
  Lines: { Ranges: { W: number }[] }[];
  MoveCursorToEndPos(): void;
  Document_SetThisElementCurrent(update: boolean): void;
};
type Engine = {
  AscCommon: { History: { Index: number } };
  editor: {
    zoom(percent: number): void;
    zoomFitToPage(): void;
    WordControl: {
      m_dScrollY: number;
      m_dScrollX: number;
      m_nZoomValue: number;
      m_nZoomType: number;
      m_oScrollHorApi: { scrollToX(x: number): void };
      m_oLogicDocument: {
        Content: Paragraph[];
        RemoveSelection(): void;
        FullRecalc: { Id: unknown };
        Layout: { IsReadMode(): boolean };
      };
    };
  };
};
const engine = (page: Page) => page.getByTestId("engine-frame").contentFrame().locator("body");
const tapText = (page: Page, y: number) =>
  page
    .locator("iframe")
    .first()
    .click({ position: { x: 100, y } });
const insertTable = async (page: Page) => {
  await page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true }).click();
  await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
};

test.use(PHONE);

const insertContents = async (page: Page, testInfo: TestInfo) => {
  const chapters = ["Eins", "Zwei", "Drei"].map((name) => paragraph(name, HEADING)).join(PAGE_BREAK);
  await open(page, testInfo, docx(chapters));
  await tapText(page, 25);
  await page.keyboard.press("Control+Home");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Inhaltsverzeichnis", exact: true }).click();
  // In den Eintrag „Zwei“.
  await tapText(page, 50);
};

test("F9 in a table of contents writes the page numbers of the pages", async ({ page }, testInfo) => {
  await insertContents(page, testInfo);
  await page.keyboard.press("F9");
  await save(page);
  const texts = (await storedXml(page, openFileId(page)))
    .replace(/<w:instrText[^>]*>[^<]*<\/w:instrText>/g, "")
    .split("</w:p>")
    .map((part) => part.replace(/<[^>]+>/g, "").trim());
  // Vor „Zwei“ und „Drei“ steht je ein Seitenumbruch.
  expect(texts.slice(0, 3)).toEqual(["Eins1", "Zwei2", "Drei3"]);
});

const run = (text: string, properties = "") =>
  `<w:r><w:rPr>${properties}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
/** Ein Absatz, dessen Mitte in einem Link oder Inhaltssteuerelement steht. */
const textIn = (start: string, end: string) =>
  `<w:p>${run("Vor ")}${start}${run("Eins ")}${run("Zwei", "<w:b/>")}${run(" Drei")}${end}${run(" danach")}</w:p>`;

/** Markiert „Zwei“ und je zwei Zeichen davor und dahinter. */
const selectPart = async (page: Page) => {
  await tapText(page, 25);
  await page.keyboard.press("Control+Home");
  for (let at = 0; at < 7; at += 1) await page.keyboard.press("ArrowRight");
  for (let at = 0; at < 8; at += 1) await page.keyboard.press("Shift+ArrowRight");
};

/** Schriftgrad je Stück Text und die Breite der ersten Zeile, wie die Ansicht den ersten Absatz gesetzt hat. */
const laidOut = (page: Page) =>
  engine(page).evaluate(() => {
    const [first] = (window as unknown as Engine).editor.WordControl.m_oLogicDocument.Content;
    const sizes = (items: Run[]): number[] =>
      items.flatMap((item) =>
        item.Get_CompiledPr ? [item.Get_CompiledPr(false).FontSize] : sizes(item.Content),
      );
    return {
      sizes: [...new Set(sizes(first?.Content ?? []))],
      width: Math.round((first?.Lines[0]?.Ranges[0]?.W ?? 0) * 10) / 10,
    };
  });

for (const [where, start, end] of [
  ["a link", '<w:hyperlink w:anchor="ziel">', "</w:hyperlink>"],
  [
    "a content control",
    '<w:sdt><w:sdtPr><w:alias w:val="Feld"/></w:sdtPr><w:sdtContent>',
    "</w:sdtContent></w:sdt>",
  ],
] as const)
  test(`undoing a table over part of ${where} brings the text back at its size`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, docx(textIn(start, end)));
    const before = await laidOut(page);
    await selectPart(page);
    await insertTable(page);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
    expect(await laidOut(page)).toEqual(before);
  });

test("inserting a table in a long document stays at the cursor", async ({ page }, testInfo) => {
  const sentence = "Ein Satz mit einigen Wörtern, der in jeder Ansicht anders umbricht und Platz braucht. ";
  const paragraphs = Array.from({ length: 540 }, (_, index) => paragraph(`${index}. ${sentence.repeat(5)}`));
  await open(page, testInfo, docx(paragraphs.join("")));
  const isLaidOut = () =>
    engine(page).evaluate(
      () => !(window as unknown as Engine).editor.WordControl.m_oLogicDocument.FullRecalc.Id,
    );
  // Bis zum ersten Setzen im Hintergrund ist keins gemeldet.
  await page.waitForTimeout(1500);
  await expect.poll(isLaidOut).toBe(true);
  await engine(page).evaluate(() => {
    const document = (window as unknown as Engine).editor.WordControl.m_oLogicDocument;
    const middle = document.Content[270];
    document.RemoveSelection();
    middle?.MoveCursorToEndPos();
    middle?.Document_SetThisElementCurrent(true);
  });
  await page.waitForTimeout(500);
  // Der Bildlauf bei jedem Bild, das nach dem Klick auf den Schirm kommt.
  const watching = engine(page).evaluate(async () => {
    const { WordControl } = (window as unknown as Engine).editor;
    const seen = new Set<number>();
    const start = performance.now();
    while (performance.now() - start < 5000) {
      await new Promise(requestAnimationFrame);
      seen.add(Math.round(WordControl.m_dScrollY));
    }
    return [...seen];
  });
  const before = await engine(page).evaluate(
    () => (window as unknown as Engine).editor.WordControl.m_dScrollY,
  );
  await insertTable(page);
  const seen = await watching;
  expect(seen.length).toBeGreaterThan(0);
  // Eine Tabelle mit zwei Zeilen schiebt den Text höchstens um etwas mehr als einen Schirm.
  expect(before).toBeGreaterThan(50_000);
  expect(Math.min(...seen)).toBeGreaterThan(before - 2000);
});

test("what changes on the pages keeps the zoom, and F9 without a field changes nothing", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, docx(paragraph("Ein Absatz.")));
  await tapText(page, 25);
  const zoom = () =>
    engine(page).evaluate(() => (window as unknown as Engine).editor.WordControl.m_nZoomValue);
  await engine(page).evaluate(() => (window as unknown as Engine).editor.zoom(150));
  await page.keyboard.press("F9");
  expect(await zoom()).toBe(150);
  await insertTable(page);
  expect(await zoom()).toBe(150);
});

test.describe("in a window of 900 px", () => {
  test.use({ viewport: { width: 900, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("a table keeps the scroll position and the page fitted", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    const file = testInfo.outputPath("probe.docx");
    await writeFile(file, docx(Array.from({ length: 20 }, (_, at) => paragraph(`Absatz ${at}`)).join("")));
    await upload(page, file, "probe.docx");
    await page.getByRole("link", { name: "probe.docx", exact: true }).click();
    await expectEditorReady(page, errors);
    await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Mobilansicht" }).click();
    await tapText(page, 60);
    const view = () =>
      engine(page).evaluate(() => {
        const { m_dScrollX, m_nZoomValue, m_nZoomType } = (window as unknown as Engine).editor.WordControl;
        return { x: Math.round(m_dScrollX), zoom: m_nZoomValue, type: m_nZoomType };
      });
    // Ein Stück nach rechts, weder am Rand noch in der Mitte, wohin die Engine beim Vergrößern rückt.
    await engine(page).evaluate(() => {
      const { editor } = window as unknown as Engine;
      editor.zoom(200);
      editor.WordControl.m_oScrollHorApi.scrollToX(40);
    });
    expect(await view()).toEqual({ x: 40, zoom: 200, type: 0 });
    await insertTable(page);
    expect(await view()).toEqual({ x: 40, zoom: 200, type: 0 });

    await engine(page).evaluate(() => (window as unknown as Engine).editor.zoomFitToPage());
    const before = await view();
    expect(before.type).toBe(2);
    await page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true }).click();
    await page.getByRole("menuitem", { name: "Spalte rechts einfügen" }).click();
    expect(await view()).toEqual(before);
  });
});

test("undoing what the other person already has brings the text back at its size, too", async ({
  page,
  browser,
}, testInfo) => {
  await open(page, testInfo, docx(textIn('<w:hyperlink w:anchor="ziel">', "</w:hyperlink>")));
  await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const before = await laidOut(page);
  await selectPart(page);
  await insertTable(page);
  // Was verschickt ist, steht nicht mehr in der eigenen Geschichte (sdkjs Document.js Document_Undo).
  const steps = () => engine(page).evaluate(() => (window as unknown as Engine).AscCommon.History.Index);
  await expect.poll(steps).toBe(-1);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  const paragraphs = () =>
    engine(page).evaluate(
      () => (window as unknown as Engine).editor.WordControl.m_oLogicDocument.Content.length,
    );
  await expect.poll(paragraphs).toBe(1);
  expect(await laidOut(page)).toEqual(before);
});
