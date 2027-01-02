import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { pickFromFile } from "./printed";
import { test } from "./test";

/**
 * Ein PDF/A aus einem PDF zeigt denselben Text (#788): x2t zeichnete Type-1- und CFF-Schriften mit einer unserer
 * Schriften, und jeder Buchstabe wurde ein anderer (engine/scripts/draw-with-own-font.ts).
 */

const TEXT = "Größe: 5 € für Äpfel, Übung";

/** Die Standardschriften, die ein PDF nicht einbetten muss. */
const withStandardFonts = async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([420, 260]);
  const fonts = [
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanItalic,
    StandardFonts.Courier,
  ];
  for (const [index, name] of fonts.entries())
    page.drawText(TEXT, { x: 20, y: 220 - index * 32, size: 20, font: await pdf.embedFont(name) });
  page.drawText("αβγ Σ ∞", { x: 20, y: 40, size: 20, font: await pdf.embedFont(StandardFonts.Symbol) });
  return pdf.save();
};

/** Eine eingebettete CFF-Schrift, wie sie Distiller oder Ghostscript schreiben (ISO 32000-1, 9.9). */
const withEmbeddedCff = async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([420, 260]);
  const { context } = pdf;
  const file = join(import.meta.dirname, "../apps/web/node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb");
  const FontFile3 = context.register(context.flateStream(await readFile(file), { Subtype: "Type1C" }));
  const FontDescriptor = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: "ABCDEF+Beispiel",
      Flags: 32,
      FontBBox: [-200, -250, 1200, 950],
      ItalicAngle: 0,
      Ascent: 900,
      Descent: -250,
      CapHeight: 700,
      StemV: 80,
      FontFile3,
    }),
  );
  const font = context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "ABCDEF+Beispiel",
    Encoding: "WinAnsiEncoding",
    FirstChar: 32,
    LastChar: 126,
    Widths: Array.from({ length: 95 }, () => 600),
    FontDescriptor,
  });
  page.node.setFontDictionary(PDFName.of("F1"), context.register(font));
  const content = context.stream("BT /F1 24 Tf 20 180 Td (Rechnung 2026-0042) Tj ET");
  page.node.set(PDFName.of("Contents"), context.register(content));
  return pdf.save();
};

const open = async (page: Page, path: string, name: string) => {
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
};

/** Die Seite im Editor, ohne ihre Vorschau links; der zeigte den Text immer richtig. */
const picture = async (page: Page) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const shot = () => page.screenshot({ clip: { x: box.x + 200, y: box.y, width: 1000, height: 600 } });
  // Die Engine zeichnet nach dem Öffnen noch nach.
  let last = await shot();
  await expect
    .poll(async () => {
      const before = last;
      last = await shot();
      return before.equals(last);
    })
    .toBe(true);
  return last;
};

/**
 * Wie verschieden zwei Aufnahmen sind, 0 bis 1, im Verhältnis zu dem, was auf der ersten steht. Verkleinert, damit
 * anders geglättete Kanten nicht zählen: x2t zeichnet den Text als Umriss.
 */
const differenceOf = (page: Page, pngs: Buffer[]) =>
  page.evaluate(
    async (sources) => {
      const [first = [], second = []] = await Promise.all(
        sources.map(async (base64) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();
          const context = new OffscreenCanvas(image.width / 4, image.height / 4).getContext("2d");
          if (!context) throw new Error("Kein 2D-Kontext.");
          context.imageSmoothingQuality = "high";
          context.drawImage(image, 0, 0, image.width / 4, image.height / 4);
          const { data } = context.getImageData(0, 0, image.width / 4, image.height / 4);
          return Array.from({ length: data.length / 4 }, (_, index) => 255 - (data[index * 4] ?? 0));
        }),
      );
      const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
      // Der graue Rand um die Seite ist auf beiden gleich und zählt nicht als Inhalt.
      return (
        sum(first.map((value, index) => Math.abs(value - (second[index] ?? 0)))) /
        sum(first.filter((value) => value > 40))
      );
    },
    pngs.map((png) => png.toString("base64")),
  );

const downloaded = async (page: Page) => {
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await pickFromFile(page, "Als PDF/A herunterladen");
  return readFile((await (await download).path()) as string);
};

const archived = async (page: Page) => {
  await pickFromFile(page, `In ${E2E_ARCHIVE_NAME} ablegen …`);
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  const link = dialog.getByRole("link").first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  const href = (await link.getAttribute("href")) ?? "";
  return (await page.request.get(`${href.replace("/dokumente/", "/api/dokumente/")}/datei`)).body();
};

/** Wie sehr sich das PDF/A vom Original unterscheidet (`differenceOf`). */
const difference = async (
  page: Page,
  testInfo: TestInfo,
  original: Uint8Array,
  make: (page: Page) => Promise<Buffer>,
) => {
  await openOwnFolder(page, testInfo);
  const [from, to] = [testInfo.outputPath("original.pdf"), testInfo.outputPath("archiv.pdf")];
  await writeFile(from, original);
  await open(page, from, "original.pdf");
  const before = await picture(page);
  await writeFile(to, await make(page));
  await page.goBack();
  await open(page, to, "archiv.pdf");
  return await differenceOf(page, [before, await picture(page)]);
};

for (const [name, pdf, make] of [
  ["standard fonts", withStandardFonts, downloaded],
  ["embedded CFF font", withEmbeddedCff, downloaded],
  ["archive, standard fonts", withStandardFonts, archived],
] as const)
  test(`${name} – the PDF-A of a PDF shows the same text`, async ({ page }, testInfo) => {
    // Gemessen: 0,25 mit denselben Buchstaben, 1,4 bis 1,6 mit anderen.
    expect(await difference(page, testInfo, await pdf(), make)).toBeLessThan(0.6);
  });
