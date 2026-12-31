import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { addTextPages, loadReportFont, makeTextPdf, type ReportFont } from "../src/report";
import { formular, hasPoppler, tempFile } from "./pdfs";

const line = (text: string) => ({ text, x: 56, y: 100, size: 10 });

let font: ReportFont;
beforeAll(() => {
  font = loadReportFont();
});

const value = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("pages at the end of an unusual page tree", () => {
  it("stay A4 upright where the root hands down a rotation and a crop box (7.7.3.4)", async () => {
    const doc = await PDFDocument.load(formular);
    const root = doc.catalog.Pages();
    root.set(PDFName.of("Rotate"), PDFNumber.of(90));
    root.set(PDFName.of("CropBox"), doc.context.obj([10, 10, 200, 200]));
    const pdf = value(await addTextPages(await doc.save({ useObjectStreams: false }), [[line("x")]], font));
    const page = (await PDFDocument.load(pdf)).getPage(2);
    expect(page.getRotation().angle).toBe(0);
    expect(page.getCropBox()).toEqual({ x: 0, y: 0, width: 595.28, height: 841.89 });
  });

  it("are found where /Kids is an object of its own (7.3.10)", async () => {
    const doc = await PDFDocument.load(formular);
    const root = doc.catalog.Pages();
    root.set(PDFName.of("Kids"), doc.context.register(root.Kids()));
    const pdf = value(await addTextPages(await doc.save({ useObjectStreams: false }), [[line("x")]], font));
    expect((await PDFDocument.load(pdf)).getPages()).toHaveLength(3);
  });
});

describe("a letter made of parts", () => {
  /** Wie viele Punkte der Seite nicht weiß sind; pdftoppm schreibt ein PGM: Kopf, dann ein Byte je Punkt. */
  const ink = async (text: string) => {
    const file = tempFile(await makeTextPdf([[line(text)]], font, { title: "x", language: "de" }), "ink.pdf");
    execFileSync("pdftoppm", ["-gray", "-r", "72", "-singlefile", file, file]);
    const image = readFileSync(`${file}.pgm`);
    return image.subarray(image.length - 595 * 842).filter((byte) => byte < 200).length;
  };

  it.skipIf(!hasPoppler("pdftoppm"))("is drawn with all of them", async () => {
    const [plain, umlaut] = [await ink("uuuuuuuuuu"), await ink("üüüüüüüüüü")];
    expect(plain).toBeGreaterThan(0);
    // „ü“ ist in der Schrift „u“ und Trema: die Striche des u und die Punkte.
    expect(umlaut).toBeGreaterThan(plain);
  });
});
