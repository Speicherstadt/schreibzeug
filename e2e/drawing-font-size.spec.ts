import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, expectEditorReady, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { partXml } from "./docx";

/**
 * Der Schriftgrad von Text in Textfeldern und Tabellen: Die Leiste zeigt die Größe aus dem Dokument, auch wo die
 * Folie den Text verkleinert, und bei einem als Ganzes ausgewählten Objekt zählt der ganze Text darin (#533).
 */

const size = (page: Page) => page.getByTestId("font-size");
const larger = (page: Page) => page.getByRole("button", { name: "Schrift vergrößern" });
const smaller = (page: Page) => page.getByRole("button", { name: "Schrift verkleinern" });
const undo = (page: Page) => page.getByRole("button", { name: "Rückgängig" });

/** Ein Absatz je Text; `end` ist die Größe des Absatzendes. */
const line = (text: string, points: number, end = points) =>
  `<a:p><a:r><a:rPr lang="de-DE" sz="${points * 100}"/><a:t>${text}</a:t></a:r><a:endParaRPr lang="de-DE" sz="${end * 100}"/></a:p>`;

type Place = { x: number; y: number };
const WIDTH = 6_000_000;
const HEIGHT = 2_400_000;
const at = ({ x, y }: Place) => `<a:off x="${x}" y="${y}"/><a:ext cx="${WIDTH}" cy="${HEIGHT}"/>`;
const TOP = { x: 3_000_000, y: 600_000 };
const BELOW = { x: 3_000_000, y: 3_600_000 };

const box = (id: number, place: Place, text: string, fit = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Feld ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${at(place)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square">${fit}</a:bodyPr><a:lstStyle/>${text}</p:txBody></p:sp>`;

const cell = (text: string) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${text}</a:txBody><a:tcPr/></a:tc>`;

const table = (rows: string[][]) =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Tabelle"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${at(TOP)}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="${WIDTH / 2}"/><a:gridCol w="${WIDTH / 2}"/></a:tblGrid>${rows.map((cells) => `<a:tr h="${HEIGHT / 2}">${cells.map(cell).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;

const group = (...boxes: string[]) =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="8" name="Gruppe"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="3000000" y="600000"/><a:ext cx="6000000" cy="5400000"/><a:chOff x="3000000" y="600000"/><a:chExt cx="6000000" cy="5400000"/></a:xfrm></p:grpSpPr>${boxes.join("")}</p:grpSp>`;

/** vortrag.pptx, auf der ersten Folie nur diese Objekte. */
const pptx = (objects: string) => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/vortrag.pptx")));
  const name = "ppt/slides/slide1.xml";
  const slide = strFromU8(parts[name] ?? new Uint8Array());
  return zipSync({
    ...parts,
    [name]: strToU8(slide.replace(/<p:sp>.*<\/p:sp>/s, () => objects)),
  });
};

const openFile = async (page: Page, testInfo: TestInfo, name: string, content: Uint8Array) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath(name);
  await writeFile(file, content);
  await openOwnFolder(page, testInfo);
  await upload(page, file, name);
  await page.getByRole("link", { name, exact: true }).click();
  await expectEditorReady(page, errors);
};

/** Klickt auf die Folie; links steht die 260 px breite Folienliste, 0 bis 1 über Breite und Höhe daneben. */
const clickSlide = async (page: Page, x: number, y: number) => {
  const frame = page.getByTestId("engine-frame");
  const area = await frame.boundingBox();
  if (!area) throw new Error("The engine frame is not visible.");
  await frame.click({ position: { x: 260 + (area.width - 260) * x, y: area.height * y } });
};

/** Öffnet die Folie und wählt alles darauf als Ganzes aus. */
const openSelected = async (page: Page, testInfo: TestInfo, objects: string) => {
  await openFile(page, testInfo, "folie.pptx", pptx(objects));
  await clickSlide(page, 0.08, 0.5);
  await page.keyboard.press("Control+a");
};

/** Die Größen der Texte auf der Folie in der gespeicherten Datei, in Punkt. */
const slideSizes = async (page: Page) => {
  await save(page);
  const xml = partXml(await storedDocx(page, openFileId(page)), "ppt/slides/slide1.xml");
  return [...xml.matchAll(/<a:r>\s*<a:rPr[^>]* sz="(\d+)"/g)].map(
    ([, hundredths]) => Number(hundredths) / 100,
  );
};

test("text the slide shrinks to fit shows and changes its size in the document", async ({
  page,
}, testInfo) => {
  const shrunk = '<a:normAutofit fontScale="50000"/>';
  await openFile(page, testInfo, "folie.pptx", pptx(box(2, TOP, line("Verkleinerter Text", 20), shrunk)));
  await clickSlide(page, 0.35, 0.2);
  await expect(size(page)).toHaveText("20");
  await larger(page).click();
  await expect(size(page)).toHaveText("21");
  expect(await slideSizes(page)).toEqual([21]);
  await undo(page).click();
  await expect(size(page)).toHaveText("20");
  await smaller(page).click();
  await expect(size(page)).toHaveText("19");
  expect(await slideSizes(page)).toEqual([19]);
});

test("a box with several sizes, selected as a whole, keeps them apart", async ({ page }, testInfo) => {
  await openSelected(page, testInfo, box(2, TOP, line("Klein", 14) + line("Gross", 40) + line("Mittel", 24)));
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  await expect(size(page)).toHaveText("–");
  expect(await slideSizes(page)).toEqual([16, 48, 26]);
  await undo(page).click();
  await smaller(page).click();
  expect(await slideSizes(page)).toEqual([12, 36, 22]);
});

test("a table with several sizes, selected as a whole, keeps them apart", async ({ page }, testInfo) => {
  const cells = [
    [line("A", 14), line("B", 40)],
    [line("C", 18), line("D", 12)],
  ];
  await openSelected(page, testInfo, table(cells));
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await slideSizes(page)).toEqual([16, 48, 20, 14]);
});

test("boxes in a group keep their sizes apart", async ({ page }, testInfo) => {
  await openSelected(
    page,
    testInfo,
    group(box(2, TOP, line("Oben", 14) + line("Mitte", 40)), box(3, BELOW, line("Unten", 14))),
  );
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await slideSizes(page)).toEqual([16, 48, 16]);
});

test("a box and a table with one size show it, whatever the size at the end of a paragraph", async ({
  page,
}, testInfo) => {
  const cells = [[line("A", 14, 32), line("B", 14)]];
  await openSelected(
    page,
    testInfo,
    table(cells) + box(3, BELOW, line("Eins", 14) + line("Zwei", 14, 32) + line("", 60)),
  );
  await expect(size(page)).toHaveText("14");
  await larger(page).click();
  await expect(size(page)).toHaveText("15");
  expect((await slideSizes(page)).slice(0, 3)).toEqual([15, 15, 15]);
});

test("cells selected in a table show the size of their text, whatever that of an empty cell", async ({
  page,
}, testInfo) => {
  const empty = '<a:p><a:endParaRPr lang="de-DE" sz="3200"/></a:p>';
  const cells = [[line("A", 14), empty]];
  await openFile(page, testInfo, "folie.pptx", pptx(table(cells)));
  await clickSlide(page, 0.3, 0.22);
  await expect(size(page)).toHaveText("14");
  await page.keyboard.press("Home");
  for (let step = 0; step < 3; step++) await page.keyboard.press("Shift+ArrowRight");
  await expect(size(page)).toHaveText("14");
  await larger(page).click();
  await expect(size(page)).toHaveText("15");
  expect(await slideSizes(page)).toEqual([15]);
});

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';

const docxLine = (text: string, points: number) => {
  const sized = `<w:rPr><w:sz w:val="${points * 2}"/></w:rPr>`;
  return `<w:p><w:pPr>${sized}</w:pPr><w:r>${sized}<w:t>${text}</w:t></w:r></w:p>`;
};

const inBox = (text: string) => {
  const extent = 'cx="5760000" cy="2160000"';
  return `<w:p><w:r><w:drawing><wp:inline><wp:extent ${extent}/><wp:docPr id="1" name="Textfeld"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent>${text}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
};

/** Ein Textdokument mit diesem Inhalt und dieser Kopfzeile. */
const docx = (content: string, header = "<w:p/>") => {
  const part = (body: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);
  const type = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const relations = (id: string, kind: string, target: string) =>
    part(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${id}" Type="${relation}/${kind}" Target="${target}"/></Relationships>`,
    );
  return zipSync({
    "[Content_Types].xml": part(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="${type}.header+xml"/></Types>`,
    ),
    "_rels/.rels": relations("rId1", "officeDocument", "word/document.xml"),
    "word/_rels/document.xml.rels": relations("rId1", "header", "header1.xml"),
    "word/header1.xml": part(`<w:hdr ${NS}>${header}</w:hdr>`),
    "word/document.xml": part(
      `<w:document ${NS} xmlns:r="${relation}"><w:body>${content}<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  });
};

const documentSizes = async (page: Page, part = "word/document.xml") => {
  await save(page);
  const xml = partXml(await storedDocx(page, openFileId(page)), part);
  const [, inBox = ""] = /<w:txbxContent>(.*?)<\/w:txbxContent>/s.exec(xml) ?? [];
  return [...inBox.matchAll(/<w:r><w:rPr>((?:(?!<\/w:rPr>).)*)<\/w:rPr><w:t/g)].map(
    ([, properties]) => Number(/<w:sz w:val="(\d+)"/.exec(properties ?? "")?.[1]) / 2,
  );
};

test("a text box in a text document, selected as a whole, keeps several sizes apart", async ({
  page,
}, testInfo) => {
  await openFile(page, testInfo, "feld.docx", docx(inBox(docxLine("Klein", 14) + docxLine("Gross", 40))));
  const frame = page.locator("iframe").first();
  await frame.click({ position: { x: 260, y: 215 } });
  await expect(size(page)).toHaveText("14");
  // Auf dem Rand wählt der Klick das Textfeld als Ganzes aus.
  await frame.click({ position: { x: 400, y: 190 } });
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await documentSizes(page)).toEqual([16, 48]);
});

test("a text box in a header, selected as a whole, keeps several sizes apart", async ({ page }, testInfo) => {
  const header = inBox(docxLine("Klein", 14) + docxLine("Gross", 40));
  await openFile(page, testInfo, "kopf.docx", docx(docxLine("Text", 11), header));
  const frame = page.locator("iframe").first();
  // Der Doppelklick öffnet die Kopfzeile, der nächste Klick wählt das Textfeld darin aus.
  await frame.dblclick({ position: { x: 240, y: 120 } });
  await expect(size(page)).toHaveText("10");
  await frame.click({ position: { x: 240, y: 120 } });
  await expect(size(page)).toHaveText("–");
  await larger(page).click();
  expect(await documentSizes(page, "word/header1.xml")).toEqual([16, 48]);
});
