import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { SIGNATURE_BYTES } from "../src";

/** test-files/formular.pdf: zwei Seiten A4 (MediaBox 0 0 595 842), ein Formular, ohne Signatur. */
export const formular = new Uint8Array(
  readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")),
);

/** Das PDF, zertifiziert mit DocMDP (ISO 32000-1 12.8.2.2), P wie angegeben (ohne P gilt 2). */
export const certified = async (pdf: Uint8Array, p?: number) => {
  const doc = await PDFDocument.load(pdf);
  const params = doc.context.obj({ Type: "TransformParams", V: PDFName.of("1.2") });
  if (p !== undefined) params.set(PDFName.of("P"), PDFNumber.of(p));
  const signature = doc.context.register(
    doc.context.obj({
      Type: "Sig",
      Reference: [doc.context.obj({ Type: "SigRef", TransformMethod: "DocMDP", TransformParams: params })],
    }),
  );
  doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: signature }));
  return doc.save({ useObjectStreams: false });
};

/**
 * formular.pdf mit einem Köder im Trailer: der gleiche Platz für eine Signatur, wie signPdf ihn anlegt. Das
 * Update übernimmt fremde Einträge des Trailers (7.5.6), der Köder steht dann hinter dem Signaturwörterbuch.
 */
export const withDecoy = async () => {
  const star = `/${"*".repeat(10)}`;
  const decoy = `/Decoy << /ByteRange [ 0 ${star} ${star} ${star} ] /Contents <${"0".repeat(2 * SIGNATURE_BYTES)}> >>`;
  const saved = await (await PDFDocument.load(formular)).save({ useObjectStreams: false });
  const plain = new TextDecoder("latin1").decode(saved);
  const at = plain.lastIndexOf("trailer\n<<") + "trailer\n<<".length;
  return Uint8Array.from(`${plain.slice(0, at)}\n${decoy}${plain.slice(at)}`, (c) => c.charCodeAt(0));
};

/** Ob ein Programm von poppler-utils da ist; in der CI Pflicht (der Job unit installiert es). */
export const hasPoppler = (tool: "pdfsig" | "pdftoppm") => {
  try {
    execFileSync(tool, ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/** Das PDF in einer eigenen temporären Datei, für die Programme von Poppler. */
export const tempFile = (pdf: Uint8Array, name: string) => {
  const file = join(mkdtempSync(join(tmpdir(), "pdf-sign-")), name);
  writeFileSync(file, pdf);
  return file;
};

/** Die Lücke in /ByteRange und was sie umgibt, unabhängig von pdf-sign gelesen. */
export const signatureParts = (pdf: Uint8Array) => {
  const text = new TextDecoder("latin1").decode(pdf);
  const [, start = 0, end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
  const hex = text.slice(start + 1, end - 1);
  // Die Länge nennt der äußere Kopf: 30 82 LL LL.
  const length = 4 + Number.parseInt(hex.slice(4, 8), 16);
  return {
    cms: new Uint8Array(Buffer.from(hex.slice(0, 2 * length), "hex")),
    data: Buffer.concat([pdf.subarray(0, start), pdf.subarray(end)]),
    start,
    end,
  };
};
