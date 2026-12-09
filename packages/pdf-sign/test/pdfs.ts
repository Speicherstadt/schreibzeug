import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFNumber } from "pdf-lib";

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
