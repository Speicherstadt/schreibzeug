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

/** hello.docx mit einem leeren Inhaltssteuerelement zwischen den beiden Absätzen. */
const withEmptyControl = (): Uint8Array => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const xml = strFromU8(files["word/document.xml"] as Uint8Array);
  const second = "<w:p><w:r><w:rPr><w:i/>";
  expect(xml).toContain(second);
  const control = '<w:sdt><w:sdtPr><w:id w:val="78"/></w:sdtPr><w:sdtContent><w:p/></w:sdtContent></w:sdt>';
  files["word/document.xml"] = strToU8(xml.replace(second, `${control}${second}`));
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
