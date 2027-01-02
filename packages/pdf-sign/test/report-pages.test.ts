import { execFileSync } from "node:child_process";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { addInkSignature, checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import {
  addTextPages,
  loadReportFont,
  makeTextPdf,
  type ReportFont,
  stampTextPages,
  type TextLine,
} from "../src/report";
import { makeP12 } from "./identity";
import { formular, hasPoppler, tempFile } from "./pdfs";

/**
 * Seiten für den Prüfbericht (#81, Schritt 3): Sie kommen vor der ersten Signatur ans Ende, der Text
 * später als gesperrte Anmerkung darauf, ohne eine frühere Signatur anzufassen.
 */

const DATE = new Date("2026-12-31T10:00:00Z");
const line = (text: string, y = 100): TextLine => ({ text, x: 56, y, size: 10 });

let font: ReportFont;
let identity: SigningIdentity;
beforeAll(async () => {
  font = loadReportFont();
  const read = await readIdentity(makeP12("Schreibzeug", "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  identity = read.value;
});

const value = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const sign = async (pdf: Uint8Array) => value(await signPdf(pdf, identity, { date: DATE }));
const textOf = (pdf: Uint8Array, page: number) =>
  execFileSync("pdftotext", ["-layout", "-f", `${page}`, "-l", `${page}`, tempFile(pdf, "t.pdf"), "-"], {
    encoding: "utf8",
  });
const stampsOf = async (pdf: Uint8Array, page: number) => {
  const doc = await PDFDocument.load(pdf);
  return (doc.getPage(page).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => doc.context.lookup(ref, PDFDict))
    .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Stamp"));
};

const ABOUT = { title: "Prüfbericht zu Vertrag.pdf", language: "de" };

describe("pages of text at the end of a PDF", () => {
  it("appends A4 pages as an incremental update; the pages before stay as they are", async () => {
    const pdf = value(await addTextPages(formular, [[line("eins")], [line("zwei")]], font));
    expect(pdf.subarray(0, formular.length)).toEqual(formular);
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPages().map((page) => page.getSize())).toEqual([
      { width: 595, height: 842 },
      { width: 595, height: 842 },
      { width: 595.28, height: 841.89 },
      { width: 595.28, height: 841.89 },
    ]);
  });

  it("keeps the count right where the pages hang in a tree of their own (7.7.3.2)", async () => {
    // Zwei Ebenen: Die Wurzel zählt alle Blätter, nicht ihre direkten Kinder.
    const doc = await PDFDocument.create();
    const pages = [doc.addPage(), doc.addPage()];
    const root = doc.catalog.Pages();
    const inner = doc.context.obj({ Type: "Pages", Count: 2, Kids: pages.map((page) => page.ref) });
    const innerRef = doc.context.register(inner);
    for (const page of pages) page.node.set(PDFName.of("Parent"), innerRef);
    inner.set(PDFName.of("Parent"), doc.catalog.get(PDFName.of("Pages")) as never);
    root.set(PDFName.of("Kids"), doc.context.obj([innerRef]));
    root.set(PDFName.of("Count"), PDFNumber.of(2));
    const nested = await doc.save({ useObjectStreams: false });

    const added = await PDFDocument.load(value(await addTextPages(nested, [[line("drei")]], font)));
    expect(added.catalog.Pages().lookup(PDFName.of("Count"), PDFNumber).asNumber()).toBe(3);
    expect(added.getPages()).toHaveLength(3);
  });

  it("stamps the last pages without touching a signature made before", async () => {
    const pages = value(await addTextPages(formular, [[line("Prüfbericht")]], font));
    const first = await sign(pages);
    const stamped = value(
      await stampTextPages(first, 2, [{ lines: [line("Anna Berger", 200)], contents: "Anna Berger" }], {
        font,
        author: "Schreibzeug",
        date: DATE,
      }),
    );
    expect(stamped.subarray(0, first.length)).toEqual(first);
    const last = await sign(stamped);
    expect((await checkSignatures(last)).map((check) => [check.intact, check.coversWholeFile])).toEqual([
      [true, false],
      [true, true],
    ]);
    const [stamp, ...rest] = await stampsOf(last, 2);
    expect(rest).toHaveLength(0);
    // Tabelle 165: Print (Bit 3), ReadOnly (7), Locked (8), LockedContents (10).
    expect(stamp?.lookup(PDFName.of("F"), PDFNumber).asNumber()).toBe(4 + 64 + 128 + 512);
    expect(stamp?.lookup(PDFName.of("Contents"), PDFHexString).decodeText()).toBe("Anna Berger");
  });

  it("refuses a page the PDF does not have", async () => {
    const result = await stampTextPages(formular, 2, [{ lines: [line("x")], contents: "x" }], {
      font,
      author: "Schreibzeug",
      date: DATE,
    });
    expect(result).toMatchObject({ ok: false, code: "page_missing" });
  });

  it("works on a PDF with cross-reference streams and after a drawn signature", async () => {
    const streams = await (await PDFDocument.load(formular)).save({ useObjectStreams: true });
    const pages = value(await addTextPages(streams, [[line("Prüfbericht")]], font));
    const inked = value(
      await addInkSignature(pages, [{ page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }], {
        strokes: [
          [
            { x: 0, y: 0 },
            { x: 9, y: 9 },
          ],
        ],
        author: "Anna",
        date: DATE,
      }),
    );
    const stamped = value(
      await stampTextPages(inked, 2, [{ lines: [line("fertig")], contents: "fertig" }], {
        font,
        author: "Schreibzeug",
        date: DATE,
      }),
    );
    expect(await stampsOf(stamped, 2)).toHaveLength(1);
  });
});

describe("the font of the report", () => {
  it("measures a text by the advance widths of the font", () => {
    // Liberation Sans hat die Breiten von Arial: „A“ 0,667 em, „i“ 0,222 em (Adobe Core 14 AFM, Helvetica).
    expect(font.width("A", 1000)).toBeCloseTo(667, 0);
    expect(font.width("Ai", 1000)).toBeCloseTo(667 + 222, 0);
  });

  it("writes a character without a glyph, or one nobody would see, as its code point", () => {
    expect(font.shown("Jürgen Ødegård Łukasz Ελένη Наталья")).toBe("Jürgen Ødegård Łukasz Ελένη Наталья");
    expect(font.shown("王 A")).toBe("[U+738B] A");
    expect(font.shown("😀")).toBe("[U+1F600]");
    // Umkehrung der Schreibrichtung, Zeilenumbruch, einzelnes Surrogat; Hebräisch liefe verkehrt herum.
    expect(font.shown("a\u202Eb\nc\uD800")).toBe("a[U+202E]b[U+000A]c[U+D800]");
    expect(font.shown("דן")).toBe("[U+05D3][U+05DF]");
    // Zusammengesetzt, wie die Schrift es hat: „u“ mit Trema wird „ü“.
    expect(font.shown("Ju\u0308rgen")).toBe("Jürgen");
  });

  it("has a title and a language, for screen readers", async () => {
    const doc = await PDFDocument.load(await makeTextPdf([[line("Prüfbericht")]], font, ABOUT));
    expect(doc.getTitle()).toBe("Prüfbericht zu Vertrag.pdf");
    expect(doc.catalog.lookup(PDFName.of("Lang"), PDFString).decodeText()).toBe("de");
  });

  it("embeds only the glyphs it uses", async () => {
    const pdf = await makeTextPdf([[line("Prüfbericht")]], font, ABOUT);
    // Die ganze Schrift hat 410 KB; elf Buchstaben mit Tabellen bleiben weit darunter.
    expect(pdf.length).toBeLessThan(40_000);
  });

  it.skipIf(!hasPoppler("pdfsig"))("can be read, searched and copied (Poppler)", async () => {
    const text = "Prüfbericht für Ødegård, Łukasz, Ελένη und Наталья (王)";
    const separate = await makeTextPdf([[line(text)]], font, ABOUT);
    expect(textOf(separate, 1)).toContain("Prüfbericht für Ødegård, Łukasz, Ελένη und Наталья ([U+738B])");
    const pages = value(await addTextPages(formular, [[line(text)]], font));
    expect(textOf(pages, 3)).toContain("Łukasz, Ελένη und Наталья");
    const fonts = execFileSync("pdffonts", [tempFile(separate, "f.pdf")], { encoding: "utf8" });
    expect(fonts).toMatch(/[A-Z]{6}\+LiberationSans\s+CID TrueType\s+Identity-H\s+yes yes yes/);
  });
});
