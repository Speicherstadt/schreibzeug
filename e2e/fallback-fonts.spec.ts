import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { openField } from "./pdf-page";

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
    expect(await koreanFonts(page)).toEqual([]);
    // Genau die Silbe, an der die Engine misst.
    await page.keyboard.type("가");
    await expect.poll(() => koreanFonts(page)).toEqual(["NanumGothic"]);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
