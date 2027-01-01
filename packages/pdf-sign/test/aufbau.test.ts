import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

/**
 * Was das Update schreibt, an Dateien, wie es sie gibt: hybride Querverweise (7.5.8.4), /Annots und
 * /Fields als indirekte Arrays, eine Datei ohne Zeilenende hinter %%EOF.
 */

const testFile = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files", name)));
const formular = testFile("formular.pdf");
const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const fromLatin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

let anna: SigningIdentity;
let bernd: SigningIdentity;

beforeAll(async () => {
  const identity = async (name: string) => {
    const read = await readIdentity(makeP12(name, "geheim"), "geheim");
    if (!read.ok) throw new Error(read.error);
    return read.value;
  };
  anna = await identity("Anna Berger");
  bernd = await identity("Bernd Krause");
}, 120_000);

const twice = async (pdf: Uint8Array) => {
  let signed = pdf;
  for (const who of [anna, bernd]) {
    const result = await signPdf(signed, who, { date: new Date("2026-12-09T10:00:00Z") });
    if (!result.ok) throw new Error(result.error);
    signed = result.value;
  }
  return signed;
};

const hasPdfsig = (() => {
  try {
    execFileSync("pdfsig", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/**
 * formular.pdf mit Objekt-Streams als hybride Datei wie aus Word: ein Abschnitt als Tabelle, die nur
 * Objekt 0 nennt, und /XRefStm auf den Querverweis-Stream mit allen anderen Objekten (7.5.8.4).
 */
const hybrid = async () => {
  const streamed = await (await PDFDocument.load(formular)).save({ useObjectStreams: true });
  const text = latin1(streamed);
  const stream = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1]);
  const dict = text.slice(stream);
  const root = /\/Root (\d+ \d+ R)/.exec(dict)?.[1];
  const size = /\/Size (\d+)/.exec(dict)?.[1];
  const tableAt = streamed.length + 1;
  const table = `\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size ${size} /Root ${root} /XRefStm ${stream} >>\n`;
  return Buffer.concat([streamed, fromLatin1(`${table}startxref\n${tableAt}\n%%EOF\n`)]);
};

describe("hybride Querverweise (ISO 32000-1 7.5.8.4)", () => {
  it("signiert eine Datei, deren Objekte nur der Stream hinter /XRefStm nennt, zweimal", async () => {
    const pdf = await hybrid();
    const signed = await twice(pdf);
    expect((await checkSignatures(signed)).map((check) => check.intact)).toEqual([true, true]);
    expect((await PDFDocument.load(signed)).getPageCount()).toBe(2);
  });

  it("nimmt /XRefStm nicht in den Trailer des Updates mit; es gehört zu seinem Abschnitt", async () => {
    const pdf = await hybrid();
    const appended = latin1((await twice(pdf)).subarray(pdf.length));
    expect(appended).toContain("trailer");
    expect(appended).not.toContain("/XRefStm");
  });

  it.skipIf(!hasPdfsig && !process.env.CI)("hält für Poppler beide Signaturen", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "pdfsig-")), "hybrid.pdf");
    writeFileSync(file, await twice(await hybrid()));
    const report = execFileSync("pdfsig", [file], { encoding: "utf8" });
    expect(report.match(/Signature Validation: Signature is Valid\./g)).toHaveLength(2);
  });
});

describe("indirekte Arrays /Annots und /Fields", () => {
  /** formular.pdf, /Annots der ersten Seite und /Fields des Formulars als eigene Objekte. */
  const indirectArrays = async () => {
    const doc = await PDFDocument.load(formular);
    const page = doc.getPage(0).node;
    const form = doc.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
    for (const [dict, key] of [
      [page, "Annots"],
      [form, "Fields"],
    ] as const) {
      dict.set(PDFName.of(key), doc.context.register(dict.lookup(PDFName.of(key), PDFArray)));
    }
    return doc.save({ useObjectStreams: false });
  };

  it("schreibt die Arrays mit dem neuen Feld neu, sodass ein Leser beide Signaturfelder findet", async () => {
    const pdf = await indirectArrays();
    expect(latin1(pdf)).not.toContain("/Annots [");
    const signed = await PDFDocument.load(await twice(pdf));
    const signatureFields = (array: PDFArray) =>
      array
        .asArray()
        .filter((ref) => signed.context.lookup(ref, PDFDict).get(PDFName.of("FT")) === PDFName.of("Sig"));
    const annots = signed.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray);
    const fields = signed.catalog
      .lookup(PDFName.of("AcroForm"), PDFDict)
      .lookup(PDFName.of("Fields"), PDFArray);
    expect(signatureFields(annots)).toHaveLength(2);
    expect(signatureFields(fields)).toHaveLength(2);
  });
});

describe("das Ende der Datei", () => {
  it("beginnt das Update auf einer neuen Zeile, wenn %%EOF ohne Zeilenende endet (7.5.5)", async () => {
    const rechnung = testFile("rechnung.pdf");
    expect(latin1(rechnung).endsWith("%%EOF")).toBe(true);
    const appended = latin1((await twice(rechnung)).subarray(rechnung.length));
    expect(appended).toMatch(/^\r?\n\d+ 0 obj\b/);
  });
});
