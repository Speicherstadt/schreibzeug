import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFNumber, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { addInkSignature, type FieldBox, type InkPoint, readIdentity, shownPages, signPdf } from "../src";
import { makeP12 } from "./identity";
import { formular, hasPoppler, tempFile } from "./pdfs";

/**
 * Angriffe auf die Unterschrift in Feldern aus der Sicherheitsprüfung von #167 (sicherheit-pruefen):
 * Striche und Felder kommen von außen, das PDF auch. Der Angriff über /L nach dem Update steht in
 * test/linearisiert-danach.test.ts.
 */

const DATE = new Date("2026-12-09T10:00:00Z");
const LINE: InkPoint[][] = [
  [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ],
];
const FIELD: FieldBox = { page: 0, x: 0.1, y: 0.1, width: 0.3, height: 0.1 };
const run = (pdf: Uint8Array, fields: FieldBox[] = [FIELD], strokes = LINE) =>
  addInkSignature(pdf, fields, { strokes, author: "Gast", date: DATE });

/** Zwei Seiten 600 × 400 pt, die dasselbe indirekte /Annots-Array nennen (7.3.10 erlaubt das). */
const sharedAnnots = async () => {
  const doc = await PDFDocument.create();
  const [first, second] = [doc.addPage([600, 400]), doc.addPage([600, 400])];
  const shared = doc.context.register(doc.context.obj([]));
  first.node.set(PDFName.of("Annots"), shared);
  second.node.set(PDFName.of("Annots"), shared);
  return doc.save({ useObjectStreams: false });
};

const annotsOf = async (pdf: Uint8Array, page: number) =>
  (await PDFDocument.load(pdf)).getPage(page).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ??
  [];

/** Eine Seite 600 × 400 pt mit einer anderen Box als Zahlen, wie sie im PDF stehen. */
const withBox = async (key: "CropBox" | "MediaBox", box: number[]) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  page.node.set(PDFName.of(key), doc.context.obj(box));
  return doc.save({ useObjectStreams: false });
};

describe("attacks on a drawn signature in fields", () => {
  it("does not show the signature on a page without a field that shares /Annots with it", async () => {
    const result = await run(await sharedAnnots());
    if (!result.ok) throw new Error(result.error);
    expect(await annotsOf(result.value, 0)).toHaveLength(1);
    expect(await annotsOf(result.value, 1)).toHaveLength(0);
    if (hasPoppler("pdftoppm")) {
      // Seite 2 bleibt weiß: Poppler zeigt dort keine Striche.
      const file = tempFile(result.value, "geteilt.pdf");
      execFileSync("pdftoppm", ["-gray", "-r", "36", "-f", "2", "-l", "2", file, `${file}-seite`]);
      const pgm = readFileSync(`${file}-seite-2.pgm`);
      const header = /^P5\s+\d+\s+\d+\s+255\s/.exec(new TextDecoder("latin1").decode(pgm.subarray(0, 50)));
      expect(Math.min(...pgm.subarray(header?.[0].length ?? 0))).toBe(255);
    }
  });

  it("does not add the signature field of a digital signature to a page that shares /Annots", async () => {
    const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
    if (!identity.ok) throw new Error(identity.error);
    const signed = await signPdf(await sharedAnnots(), identity.value, { date: DATE });
    if (!signed.ok) throw new Error(signed.error);
    expect(await annotsOf(signed.value, 0)).toHaveLength(1);
    expect(await annotsOf(signed.value, 1)).toHaveLength(0);
  }, 120_000);

  it("refuses points so large that the fitting would write NaN", async () => {
    const huge = [
      [
        { x: -1e308, y: 0 },
        { x: 1e308, y: 0 },
      ],
    ];
    expect(await run(formular, [FIELD], huge)).toEqual({
      ok: false,
      code: "ink_invalid_points",
      error: "Die Unterschrift enthält ungültige Punkte.",
    });
    const large = [
      [
        { x: 0, y: 0 },
        { x: 1_000_001, y: 0 },
      ],
    ];
    expect((await run(formular, [FIELD], large)).ok).toBe(false);
    const edge = [
      [
        { x: -1_000_000, y: 0 },
        { x: 1_000_000, y: 0 },
      ],
    ];
    expect((await run(formular, [FIELD], edge)).ok).toBe(true);
  });

  it("refuses more points and fields than a signature needs", async () => {
    const points = (count: number) => [Array.from({ length: count }, (_, x) => ({ x: x % 500, y: x % 7 }))];
    expect((await run(formular, [FIELD], points(20_000))).ok).toBe(true);
    expect(await run(formular, [FIELD], points(20_001))).toEqual({
      ok: false,
      code: "ink_too_many_points",
      error: "Die Unterschrift hat zu viele Punkte.",
    });
    const fields = (count: number) => Array.from({ length: count }, () => FIELD);
    expect((await run(formular, fields(200))).ok).toBe(true);
    expect(await run(formular, fields(201))).toEqual({
      ok: false,
      code: "too_many_fields",
      error: "Es sind zu viele Felder.",
    });
  });

  it("measures by the media box where the crop box is no rectangle, as readers do", async () => {
    // Poppler (Page.cc readBox) und pdf.js (isNumberArray(box, 4)) nehmen eine Box nur mit genau vier
    // Zahlen; mit fünf zeigen sie die MediaBox 0 0 600 400. Das Feld x 0…0,3 liegt bei x 0…180 pt.
    const result = await run(await withBox("CropBox", [300, 0, 600, 400, 0]), [
      { page: 0, x: 0, y: 0, width: 0.3, height: 0.5 },
    ]);
    if (!result.ok) throw new Error(result.error);
    const after = await PDFDocument.load(result.value);
    const [ref] = after.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
    const rect = after.context
      .lookup(ref, PDFDict)
      .lookup(PDFName.of("Rect"), PDFArray)
      .asArray()
      .map((n) => (n as PDFNumber).asNumber());
    expect(rect).toEqual([0, 200, 180, 400]);
  });

  it("refuses a page whose media box is no rectangle, as a value", async () => {
    expect(await run(await withBox("MediaBox", [0, 0, 600, 400, 0]))).toEqual({
      ok: false,
      code: "no_media_box",
      error: "Die Seite hat keine lesbare Größe (MediaBox).",
    });
  });
});

// Hinweise der Sicherheitsprüfung zu #170: Was pdf-lib nicht als Drehung oder Fläche lesen kann,
// lehnen Dialog (shownPages) und Server (addInkSignature) mit eigener Meldung ab, statt zu werfen.
describe("a page whose turn or size makes no sense", () => {
  const pageWith = async (change: (doc: PDFDocument, page: ReturnType<PDFDocument["addPage"]>) => void) => {
    const doc = await PDFDocument.create();
    change(doc, doc.addPage([600, 400]));
    return doc.save({ useObjectStreams: false });
  };
  const odd = {
    "a name for /Rotate": () => PDFName.of("Ninety"),
    "a string for /Rotate": () => PDFString.of("90"),
    "an array for /Rotate": (doc: PDFDocument) => doc.context.obj([90]),
  };
  for (const [what, value] of Object.entries(odd)) {
    it(`is refused with ${what}`, async () => {
      const pdf = await pageWith((doc, page) => page.node.set(PDFName.of("Rotate"), value(doc)));
      expect(await shownPages(pdf)).toMatchObject({ ok: false, error: expect.stringMatching(/Drehung/) });
      expect(await run(pdf)).toMatchObject({ ok: false, error: expect.stringMatching(/Drehung/) });
    });
  }

  it("is refused when the page has no area (MediaBox 0 0 0 0)", async () => {
    const pdf = await pageWith((_, page) => page.setMediaBox(0, 0, 0, 0));
    expect(await shownPages(pdf)).toMatchObject({ ok: false, error: expect.stringMatching(/Fläche/) });
    expect(await run(pdf)).toMatchObject({ ok: false, error: expect.stringMatching(/Fläche/) });
  });
});
