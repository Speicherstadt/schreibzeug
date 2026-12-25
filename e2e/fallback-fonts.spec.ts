import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { collectErrors, expectEditorReady, openDocument, openOwnFolder, save, upload } from "./app";
import { fieldState, openField } from "./pdf-page";

/** Welche koreanischen Schriften die Engine vorgemerkt hat (common/libfont/character.js); nur für Tests. */
const koreanFonts = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type Fonts = { FontPickerByCharacter: { FontsByRange: Record<string, string> } };
    const { FontPickerByCharacter } = (window as unknown as { AscFonts: Fonts }).AscFonts;
    return Object.keys(FontPickerByCharacter.FontsByRange).filter((name) => name.startsWith("Nanum"));
  });
};

const LINES = { name: "Zeilen", at: [200, 560] } as const;
const writeForm = async (path: string) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const lines = pdf.getForm().createTextField(LINES.name);
  lines.enableMultiline();
  lines.addToPage(page, { x: 100, y: 500, width: 300, height: 100 });
  await writeFile(path, await pdf.save());
};

const intoPage = (page: Page) => page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
/** Rechts neben der Liste der Folien, im Titel. */
const intoTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
};

// Für die Breite eines Leerzeichens merkte die Engine zwei koreanische Schriften vor, 18 MB (#556).
for (const { file, begin } of [
  { file: "hello.docx", begin: intoPage },
  { file: "vortrag.pptx", begin: intoTitle },
  { file: "formular.pdf", begin: (page: Page) => openField(page, LINES) },
])
  test(`a space in ${file} asks for no Korean fonts, but Korean text gets its own`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    const isForm = file.endsWith(".pdf");
    const path = isForm ? testInfo.outputPath(file) : join(import.meta.dirname, "../test-files", file);
    if (isForm) await writeForm(path);
    await openOwnFolder(page, testInfo);
    await upload(page, path, file);
    await openDocument(page, file, errors);
    await begin(page);
    await page.keyboard.type("Zeile eins");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    // Das Feld misst erst, wenn es den Text übernommen hat.
    if (isForm) await expect.poll(async () => (await fieldState(page, LINES.name)).text).toBe("Zeile eins");
    expect(await koreanFonts(page)).toEqual([]);
    // Genau die Silbe, an der die Engine misst.
    await page.keyboard.type("가");
    await expect.poll(() => koreanFonts(page)).toEqual(["NanumGothic"]);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Der neue Teil `name` mit Inhaltstyp und Verweis aus dem Teil `from`. */
const withPart = (
  parts: Record<string, Uint8Array>,
  from: string,
  name: string,
  xml: string,
  type: string,
) => {
  const rels = from.replace(/([^/]*)$/, "_rels/$1.rels");
  const kind = /([a-z]+)\d*\.xml$/.exec(name)?.[1];
  const append = (part: string, end: string, more: string, empty = "") => ({
    [part]: strToU8((parts[part] ? strFromU8(parts[part]) : empty).replace(end, `${more}${end}`)),
  });
  return {
    [name]: strToU8(xml),
    ...append(
      rels,
      "</Relationships>",
      `<Relationship Id="rNeu" Type="${OFFICE}/${kind}" Target="/${name}"/>`,
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    ),
    ...append(
      "[Content_Types].xml",
      "</Types>",
      `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`,
    ),
  };
};

/** preise.xlsx mit einem Textfeld; in Zellen misst die Engine Leerzeichen anders. */
const sheetWithTextBox = async () => {
  const parts = unzipSync(await readFile(join(import.meta.dirname, "../test-files/preise.xlsx")));
  const sheet = "xl/worksheets/sheet1.xml";
  const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const at = (kind: string, col: number, row: number) =>
    `<xdr:${kind}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${kind}>`;
  const drawing = `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${A}"><xdr:twoCellAnchor>${at("from", 5, 1)}${at("to", 9, 6)}<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="2" name="Textfeld"/><xdr:cNvSpPr txBox="1"/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr><xdr:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="de-DE"/><a:t>Preise ohne Gewähr</a:t></a:r></a:p></xdr:txBody></xdr:sp><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  const xml = strFromU8(parts[sheet] ?? new Uint8Array());
  return zipSync({
    ...parts,
    [sheet]: strToU8(xml.replace("</worksheet>", `<drawing xmlns:r="${OFFICE}" r:id="rNeu"/></worksheet>`)),
    ...withPart(parts, sheet, "xl/drawings/drawing1.xml", drawing, "drawing+xml"),
  });
};

test("a space in a text box of a spreadsheet asks for no Korean fonts", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath("textfeld.xlsx");
  await writeFile(path, await sheetWithTextBox());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "textfeld.xlsx");
  await openDocument(page, "textfeld.xlsx", errors);
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  const boxes = await frame?.evaluate(() => {
    type Sheet = { Drawings: unknown[] };
    type Api = { wbModel: { aWorksheets: Sheet[] } };
    const { editor } = (window as unknown as { Asc: { editor: Api } }).Asc;
    return editor.wbModel.aWorksheets[0]?.Drawings.length;
  });
  expect(boxes).toBe(1);
  expect(await koreanFonts(page)).toEqual([]);
});

/**
 * hello.docx, in der Word Leerzeichen an koreanischen Text anpasst (balanceSingleByteDoubleByteWidth). Die Ersatzschrift
 * zu Malgun Gothic ist hier schon beim Öffnen geladen.
 */
const balancedDocx = async () => {
  const parts = unzipSync(await readFile(join(import.meta.dirname, "../test-files/hello.docx")));
  const xml = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  const fonts = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:sz w:val="28"/>';
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const document = xml("word/document.xml").replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body><w:p><w:pPr><w:rPr>${fonts}</w:rPr></w:pPr></w:p></w:body>`,
  );
  const settings = `<w:settings xmlns:w="${W}"><w:compat><w:balanceSingleByteDoubleByteWidth/></w:compat></w:settings>`;
  return zipSync({
    ...parts,
    "word/document.xml": strToU8(document),
    "word/styles.xml": strToU8(
      xml("word/styles.xml").replace('w:eastAsia="Calibri"', 'w:eastAsia="Malgun Gothic"'),
    ),
    ...withPart(parts, "word/document.xml", "word/settings.xml", settings, "wordprocessingml.settings+xml"),
  });
};

// Sonst bricht der Text nach dem Öffnen anders um als beim Tippen.
test("a space beside Korean text is as wide after typing as after opening again", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath("breite.docx");
  await writeFile(path, await balancedDocx());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "breite.docx");
  await openDocument(page, "breite.docx", errors);
  /** Die Breite, die ein Leerzeichen neben ostasiatischem Text hat (word/Editor/Paragraph/RunContent/Space.js). */
  const width = async () => {
    const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
    return frame?.evaluate(() => {
      type Run = { Content?: { Value?: number; WidthEn?: number }[] };
      type Logic = { Content: { Content: Run[] }[] };
      const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
      return editor.WordControl.m_oLogicDocument.Content.flatMap(({ Content }) => Content)
        .flatMap((run) => run.Content ?? [])
        .find((char) => char.WidthEn !== undefined)?.WidthEn;
    });
  };
  await intoPage(page);
  await page.keyboard.type("a b 가 나");
  await save(page);
  const typed = await width();
  expect(typed).toBeGreaterThan(0);
  await page.reload();
  await expectEditorReady(page, errors);
  await expect.poll(width).toBe(typed);
});
