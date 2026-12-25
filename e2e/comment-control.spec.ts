import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { documentXml, partXml } from "./docx";

/** hello.docx mit einem Inhaltssteuerelement zwischen den beiden Absätzen, leer, und was danach kommt. */
const withEmptyControl = (inside = "<w:p/>", after = ""): Uint8Array => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const xml = strFromU8(files["word/document.xml"] as Uint8Array);
  const second = "<w:p><w:r><w:rPr><w:i/>";
  expect(xml).toContain(second);
  const control = `<w:sdt><w:sdtPr><w:id w:val="78"/></w:sdtPr><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
  files["word/document.xml"] = strToU8(xml.replace(second, `${control}${after}${second}`));
  return zipSync(files);
};

// LibreOffice öffnet die Datei nicht, wenn darin die Marke vor dem ersten Text steht (#477).
test("a comment that ends in an empty content control has text before its mark, and stays when the control is filled in", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("vorlage.docx");
  writeFileSync(path, withEmptyControl());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "vorlage.docx");
  await openDocument(page, "vorlage.docx", errors);
  const fileId = openFileId(page);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Hier fehlt der Name");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("article")).toContainText("Hier fehlt der Name");
  await save(page);
  const [, content = ""] =
    (await storedXml(page, fileId)).match(/<w:sdtContent>([\s\S]*?)<\/w:sdtContent>/) ?? [];
  expect(content).toContain("<w:commentRangeEnd");
  expect(content.split("<w:commentRangeEnd")[0]).toMatch(/<w:t[^>]*>[^<]+<\/w:t>/);

  // Wer das Feld später ausfüllt, behält den Kommentar.
  await page.reload();
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("Lena");
  await save(page);
  const filled = await storedDocx(page, fileId);
  expect(documentXml(filled)).toMatch(/<w:sdtContent>[\s\S]*Lena[\s\S]*<\/w:sdtContent>/);
  expect(documentXml(filled)).toContain("<w:commentRangeEnd");
  expect(partXml(filled, "word/comments.xml")).toContain("Hier fehlt der Name");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

const LANDSCAPE =
  '<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:pPr></w:p>';

const FORMAT = '<w:rPr><w:b/><w:sz w:val="40"/></w:rPr>';
const FORMATTED = `<w:p><w:pPr><w:jc w:val="center"/>${FORMAT}</w:pPr><w:r>${FORMAT}</w:r></w:p>`;

// Einen Platzhalter ersetzt die Engine beim Hineinschreiben samt allen Absätzen und ihrem Format (#477).
for (const { name, inside, lines, keeps } of [
  {
    name: "several empty paragraphs",
    inside: "<w:p/><w:p/><w:p/>",
    lines: 5,
    keeps: /(?:<w:p[ >][\s\S]*){3}/,
  },
  { name: "a section break", inside: LANDSCAPE, lines: 2, keeps: /<w:sectPr/ },
  {
    name: "formatting",
    inside: FORMATTED,
    lines: 3,
    keeps: /<w:jc w:val="center"[\s\S]*<w:b\/><w:sz w:val="40" ?\/><\/w:rPr><w:t[^>]*>Lena/,
  },
])
  test(`a content control with ${name} before a comment keeps it when someone writes into it`, async ({
    page,
  }, testInfo) => {
    const path = testInfo.outputPath("vorlage.docx");
    writeFileSync(path, withEmptyControl(inside, "<w:p/>"));
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, path, "vorlage.docx");
    await openDocument(page, "vorlage.docx", errors);
    const fileId = openFileId(page);
    const frame = page.getByTestId("engine-frame");
    await frame.click({ position: { x: 640, y: 210 } });
    await page.keyboard.press("Control+Home");
    for (const _ of Array.from({ length: lines })) await page.keyboard.press("Shift+ArrowDown");
    await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
    await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Bitte ausfüllen");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("article")).toContainText("Bitte ausfüllen");
    await save(page);
    await page.reload();
    await expectEditorReady(page, errors);
    await frame.click({ position: { x: 640, y: 210 } });
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("Lena");
    await save(page);
    const [, content = ""] =
      (await storedXml(page, fileId)).match(/<w:sdtContent>([\s\S]*?)<\/w:sdtContent>/) ?? [];
    expect(content).toContain("Lena");
    expect(content).toMatch(keeps);
  });
