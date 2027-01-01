import type { Page } from "@playwright/test";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";

/** Ein eingescanntes PDF für die Texterkennung und der Text, den sie hineinschreibt. */

/** A4 at 150 dpi, as an office scanner saves a letter. */
const SCAN = { width: 1240, height: 1754 };

/** Text drawn into an image by the browser: a scanned letter, its words only pixels. */
export const scannedLetter = async (page: Page): Promise<Uint8Array> => {
  const png = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#111";
    context.font = "bold 56px sans-serif";
    context.fillText("Rechnung 4711", 150, 260);
    context.font = "36px sans-serif";
    context.fillText("Bitte zahlen Sie bis zum 31. Oktober.", 150, 380);
    return canvas.toDataURL("image/png");
  }, SCAN);
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(png);
  pdf.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  return pdf.save();
};

/** The text a page shows with Tj, read as WinAnsi: here, what the text layer put there. */
export const shownText = async (pdf: Uint8Array): Promise<string> => {
  const document = await PDFDocument.load(pdf);
  const contents = document.getPage(0).node.Contents();
  const streams =
    contents instanceof PDFArray ? contents.asArray().map((ref) => document.context.lookup(ref)) : [contents];
  const content = streams
    .map((stream) =>
      stream instanceof PDFRawStream
        ? new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode())
        : "",
    )
    .join("\n");
  return [...content.matchAll(/<([0-9A-Fa-f]+)> Tj/g)]
    .map(([, hex]) => new TextDecoder("latin1").decode(Uint8Array.from(Buffer.from(hex ?? "", "hex"))))
    .join("");
};
