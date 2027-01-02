import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFStream,
} from "pdf-lib";
import { describe, expect, it } from "vitest";
import { addInkSignature, checkSignatures, type FieldBox, readIdentity, shownPages, signPdf } from "../src";
import { makeP12 } from "./identity";
import { certified, formular, hasPoppler, tempFile } from "./pdfs";

const DATE = new Date("2026-12-09T10:00:00Z");
/** Ein waagerechter Strich, wie im Dialog gezeichnet: 100 Pixel breit, keine Höhe. */
const LINE = [
  [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ],
];

const ink = async (pdf: Uint8Array, fields: FieldBox[], strokes = LINE) => {
  const result = await addInkSignature(pdf, fields, { strokes, author: "Clara Diehl", date: DATE });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Die Anmerkungen einer Seite als Wörterbücher. */
const annotations = async (pdf: Uint8Array, page = 0) => {
  const doc = await PDFDocument.load(pdf);
  const annots = doc.getPage(page).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots.map((ref) => doc.context.lookup(ref, PDFDict));
};
const inks = async (pdf: Uint8Array, page = 0) =>
  (await annotations(pdf, page)).filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink"));

const numbers = (array: PDFArray | undefined) =>
  (array?.asArray() ?? []).map((value) => (value as PDFNumber).asNumber());
const rectOf = (annot: PDFDict) => numbers(annot.lookup(PDFName.of("Rect"), PDFArray));
const inkListOf = (annot: PDFDict) =>
  (annot.lookup(PDFName.of("InkList"), PDFArray).asArray() as PDFArray[]).map((path) =>
    numbers(annot.context.lookup(path, PDFArray)),
  );

const expectClose = (actual: number[], expected: number[]) => {
  expect(actual).toHaveLength(expected.length);
  for (const [index, value] of actual.entries()) expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 1);
};

/** Eine leere Seite 600 × 400 pt, gedreht, wie ein Leser sie zeigt (ISO 32000-1 Tabelle 30, /Rotate). */
const rotatedPage = async (rotation: number, cropBox?: [number, number, number, number]) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  page.setRotation(degrees(rotation));
  if (cropBox) page.setCropBox(...cropBox);
  return doc.save({ useObjectStreams: false });
};

describe("a drawn signature in fields (ISO 32000-1 12.5.6.13, ink annotations)", () => {
  it("appends it as an incremental update and leaves the bytes before as they were", async () => {
    const signed = await ink(formular, [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.1 }]);
    expect(signed.subarray(0, formular.length)).toEqual(formular);
    expect(new TextDecoder("latin1").decode(signed.subarray(formular.length))).toMatch(
      /startxref\s+\d+\s+%%EOF\s*$/,
    );
  });

  it("puts the strokes into the field as the page shows it, with their proportions", async () => {
    // A4, 595 × 842 pt. Feld: x 0,5…0,8 und y 0,8…0,9 der Seite von oben links, also x 297,5…476
    // und, von unten gezählt, y 842 − 0,9 · 842 = 84,2 … 842 − 0,8 · 842 = 168,4. Der Strich ist
    // 100 Pixel breit und hat keine Höhe: Er füllt die Breite des Felds in seiner Mitte,
    // y = 842 − 0,85 · 842 = 126,3, bis auf den halben Stift (0,6 pt) an jedem Rand, damit das
    // Erscheinungsbild ihn nicht abschneidet (Tabelle 95, /BBox): x 298,1…475,4.
    const [annot, ...rest] = await inks(
      await ink(formular, [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.1 }]),
    );
    expect(rest).toEqual([]);
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), [297.5, 84.2, 476, 168.4]);
    expect(inkListOf(annot)).toHaveLength(1);
    expectClose(inkListOf(annot)[0] ?? [], [298.1, 126.3, 475.4, 126.3]);
    // Drucken und gesperrt (12.5.3, Tabelle 165: Bits 3 und 8), so dass ein Leser sie nicht verschiebt.
    expect(annot.lookup(PDFName.of("F"), PDFNumber).asNumber()).toBe(4 + 128);
    expect(annot.lookup(PDFName.of("T"), PDFHexString).decodeText()).toBe("Clara Diehl");
  });

  it("draws it with an appearance stream over the field, so every reader shows the same", async () => {
    const [annot] = await inks(await ink(formular, [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.1 }]));
    const appearance = annot?.lookup(PDFName.of("AP"), PDFDict).lookup(PDFName.of("N"));
    expect(appearance).toBeInstanceOf(PDFStream);
    const stream = appearance as PDFStream;
    expect(stream.dict.get(PDFName.of("Subtype"))).toBe(PDFName.of("Form"));
    expectClose(numbers(stream.dict.lookup(PDFName.of("BBox"), PDFArray)), [297.5, 84.2, 476, 168.4]);
    const content = new TextDecoder().decode(stream.getContents());
    expect(content).toMatch(/298\.1 126\.3 m\s+475\.4 126\.3 l\s+S/);
  });

  it("puts the same signature into every field given, on several pages", async () => {
    const signed = await ink(formular, [
      { page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.05 },
      { page: 1, x: 0.6, y: 0.9, width: 0.3, height: 0.05 },
      { page: 1, x: 0.1, y: 0.9, width: 0.3, height: 0.05 },
    ]);
    expect(await inks(signed, 0)).toHaveLength(1);
    expect(await inks(signed, 1)).toHaveLength(2);
  });

  it("keeps the page's other annotations and the form", async () => {
    const before = (await annotations(formular, 0)).length;
    const signed = await ink(formular, [{ page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.05 }]);
    expect(await annotations(signed, 0)).toHaveLength(before + 1);
    expect((await PDFDocument.load(signed)).getForm().getTextField("name")).toBeTruthy();
  });

  it("writes the /Annots array anew when the page refers to it indirectly (7.3.10)", async () => {
    // formular.pdf mit /Annots als eigenem Objekt: Das Update muss dieses Objekt neu schreiben, sonst
    // liest jeder Leser das alte Array ohne die Unterschrift.
    const doc = await PDFDocument.load(formular);
    const page = doc.getPage(0).node;
    page.set(PDFName.of("Annots"), doc.context.register(page.lookup(PDFName.of("Annots"), PDFArray)));
    const pdf = await doc.save({ useObjectStreams: false });
    const before = (await annotations(pdf, 0)).length;
    const signed = await ink(pdf, [{ page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.05 }]);
    expect(await annotations(signed, 0)).toHaveLength(before + 1);
    expect(await inks(signed, 0)).toHaveLength(1);
  });

  // Gedrehte Seiten: Der Leser zeigt die Seite im Uhrzeigersinn gedreht (Tabelle 30, /Rotate). Die
  // Erwartungen von Hand: Seite 600 × 400 pt; das Feld oben links, halb so breit und ein Viertel so
  // hoch wie die angezeigte Seite; der Strich waagerecht, wie man ihn auf dem Bildschirm sieht.
  it("places the field on a page turned by 90° as the reader shows it, and the strokes upright", async () => {
    // Angezeigt 400 × 600: Feld 0…200 × 0…150 pt. Oben links der Anzeige ist (0, 0) der Seite, nach
    // rechts wächst y, nach unten x: Rect 0 0 150 200. Der Strich liegt in der Höhe 75 der Anzeige
    // quer über 200 pt, bis auf den halben Stift, also bei x = 75 von y = 0,6 bis 199,4.
    const [annot] = await inks(
      await ink(await rotatedPage(90), [{ page: 0, x: 0, y: 0, width: 0.5, height: 0.25 }]),
    );
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), [0, 0, 150, 200]);
    expectClose(inkListOf(annot)[0] ?? [], [75, 0.6, 75, 199.4]);
  });

  it("reads /Rotate −90 as 270 and 450 as 90, both multiples of 90 (Table 30)", async () => {
    // Wie Poppler (pdfinfo zeigt bei /Rotate −90 „Page rot: 270“): dieselben Rechtecke wie bei 270° und 90°.
    const field = [{ page: 0, x: 0, y: 0, width: 0.5, height: 0.25 }];
    const [minus90] = await inks(await ink(await rotatedPage(-90), field));
    const [plus450] = await inks(await ink(await rotatedPage(450), field));
    if (!minus90 || !plus450) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(minus90), [450, 200, 600, 400]);
    expectClose(rectOf(plus450), [0, 0, 150, 200]);
  });

  it("places the field on a page turned by 180°", async () => {
    // Angezeigt 600 × 400: Feld 0…300 × 0…100. Oben links der Anzeige ist (600, 0): x = 600 − 0…300,
    // der Strich in der Höhe 50 von 600 − 0,6 bis 600 − 299,4.
    const [annot] = await inks(
      await ink(await rotatedPage(180), [{ page: 0, x: 0, y: 0, width: 0.5, height: 0.25 }]),
    );
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), [300, 0, 600, 100]);
    expectClose(inkListOf(annot)[0] ?? [], [599.4, 50, 300.6, 50]);
  });

  it("places the field on a page turned by 270°", async () => {
    // Angezeigt 400 × 600: Feld 0…200 × 0…150. Oben links der Anzeige ist (600, 400); nach rechts
    // fällt y, nach unten fällt x: x = 600 − 0…150, y = 400 − 0…200; der Strich bei x = 525, von
    // y = 400 − 0,6 bis 400 − 199,4.
    const [annot] = await inks(
      await ink(await rotatedPage(270), [{ page: 0, x: 0, y: 0, width: 0.5, height: 0.25 }]),
    );
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), [450, 200, 600, 400]);
    expectClose(inkListOf(annot)[0] ?? [], [525, 399.4, 525, 200.6]);
  });

  it("measures the page by its crop box, the part a reader shows (14.11.2)", async () => {
    const pdf = await rotatedPage(0, [50, 50, 500, 300]);
    const [annot] = await inks(await ink(pdf, [{ page: 0, x: 0, y: 0, width: 1, height: 1 }]));
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), [50, 50, 550, 350]);
  });

  // Seite 600 × 400 pt mit CropBox 50 50 550 350 (500 × 300), gedreht; Feld wie oben.
  it("measures a turned page by its crop box too", async () => {
    // 90°: angezeigt 300 × 500, Feld 0…150 × 0…125. x = 50 + 0…125, y = 50 + 0…150; der Strich in
    // der Höhe 62,5 der Anzeige, also bei x = 112,5, von y = 50,6 bis 199,4.
    const [turned] = await inks(
      await ink(await rotatedPage(90, [50, 50, 500, 300]), [
        { page: 0, x: 0, y: 0, width: 0.5, height: 0.25 },
      ]),
    );
    if (!turned) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(turned), [50, 50, 175, 200]);
    expectClose(inkListOf(turned)[0] ?? [], [112.5, 50.6, 112.5, 199.4]);
    // 270°: x = 550 − 0…125, y = 350 − 0…150; der Strich bei x = 487,5, von y = 349,4 bis 200,6.
    const [back] = await inks(
      await ink(await rotatedPage(270, [50, 50, 500, 300]), [
        { page: 0, x: 0, y: 0, width: 0.5, height: 0.25 },
      ]),
    );
    if (!back) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(back), [425, 200, 550, 350]);
    expectClose(inkListOf(back)[0] ?? [], [487.5, 349.4, 487.5, 200.6]);
  });

  /** formular.pdf mit einer anderen CropBox auf Seite 1, als Zahlen, wie sie im PDF stehen. */
  const withCropBox = async (box: number[]) => {
    const doc = await PDFDocument.load(formular);
    doc.getPage(0).node.set(PDFName.of("CropBox"), doc.context.obj(box));
    return doc.save({ useObjectStreams: false });
  };
  const A4_FIELD = { page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.1 };
  const A4_RECT = [297.5, 84.2, 476, 168.4];

  it("cuts a crop box that reaches beyond the media box down to it (14.11.2)", async () => {
    // CropBox 0 0 612 1008 auf A4 (MediaBox 0 0 595 842): sichtbar ist nur die MediaBox.
    const [annot] = await inks(await ink(await withCropBox([0, 0, 612, 1008]), [A4_FIELD]));
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), A4_RECT);
  });

  it("reads a crop box given by its other two corners (7.9.5)", async () => {
    const [annot] = await inks(await ink(await withCropBox([595, 842, 0, 0]), [A4_FIELD]));
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), A4_RECT);
  });

  it("takes the media box when the crop box lies outside it", async () => {
    const [annot] = await inks(await ink(await withCropBox([1000, 1000, 1200, 1200]), [A4_FIELD]));
    if (!annot) throw new Error("Keine Ink-Anmerkung.");
    expectClose(rectOf(annot), A4_RECT);
  });

  it("keeps an earlier digital signature intact", async () => {
    const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
    if (!identity.ok) throw new Error(identity.error);
    const signedByAnna = await signPdf(formular, identity.value, { reason: "Angebot", date: DATE });
    if (!signedByAnna.ok) throw new Error(signedByAnna.error);
    const withInk = await ink(signedByAnna.value, [{ page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.1 }]);
    expect(await checkSignatures(withInk)).toMatchObject([
      { signer: "Anna Berger", intact: true, coversWholeFile: false, problem: null },
    ]);
    if (hasPoppler("pdfsig")) {
      expect(
        execFileSync("pdfsig", [tempFile(withInk, "unterschrieben.pdf")], { encoding: "utf8" }),
      ).toContain("Signature Validation: Signature is Valid.");
    }
  }, 120_000);

  it.runIf(hasPoppler("pdftoppm"))("is drawn where the field is when Poppler renders the page", async () => {
    // Bei 72 dpi ist ein Pixel ein Punkt; Zeile 842 − 126,3 ≈ 716 von oben, Spalte 300…470.
    const signed = await ink(formular, [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.1 }]);
    const file = tempFile(signed, "unterschrieben.pdf");
    execFileSync("pdftoppm", ["-gray", "-r", "72", "-f", "1", "-l", "1", file, `${file}-seite`]);
    const pgm = readFileSync(`${file}-seite-1.pgm`);
    const header = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(new TextDecoder("latin1").decode(pgm.subarray(0, 50)));
    if (!header?.[1]) throw new Error("Kein PGM.");
    const width = Number(header[1]);
    const pixels = pgm.subarray(header[0].length);
    const darkest = (row: number, from: number, to: number) =>
      Math.min(
        ...[row - 1, row, row + 1].flatMap((y) => [...pixels.subarray(y * width + from, y * width + to)]),
      );
    expect(darkest(716, 300, 470)).toBeLessThan(160);
    expect(darkest(600, 300, 470)).toBe(255);
  });

  describe("refuses", () => {
    const refusal = async (pdf: Uint8Array, fields: FieldBox[], strokes = LINE) =>
      addInkSignature(pdf, fields, { strokes, author: "Clara Diehl", date: DATE });

    it("a field on a page the PDF does not have", async () => {
      expect(await refusal(formular, [{ page: 2, x: 0, y: 0, width: 0.1, height: 0.1 }])).toEqual({
        ok: false,
        code: "page_missing",
        error: "Ein Feld liegt auf einer Seite, die das PDF nicht hat.",
      });
    });

    it("a field that reaches beyond its page or has no size", async () => {
      const outside = "Ein Feld liegt nicht ganz auf seiner Seite.";
      for (const box of [
        { x: 0.9, y: 0, width: 0.2, height: 0.1 },
        { x: -0.1, y: 0, width: 0.2, height: 0.1 },
        { x: 0, y: 0, width: 0, height: 0.1 },
        { x: 0, y: Number.NaN, width: 0.1, height: 0.1 },
      ]) {
        expect(await refusal(formular, [{ page: 0, ...box }])).toEqual({
          ok: false,
          code: "field_off_page",
          error: outside,
        });
      }
    });

    it("no field, or a drawing without points", async () => {
      expect(await refusal(formular, [])).toEqual({
        ok: false,
        code: "no_fields",
        error: "Es gibt kein Feld für die Unterschrift.",
      });
      const empty = { ok: false, code: "ink_empty", error: "Die Unterschrift ist leer." };
      expect(await refusal(formular, [{ page: 0, x: 0, y: 0, width: 0.1, height: 0.1 }], [])).toEqual(empty);
      expect(await refusal(formular, [{ page: 0, x: 0, y: 0, width: 0.1, height: 0.1 }], [[]])).toEqual(
        empty,
      );
      expect(
        await refusal(
          formular,
          [{ page: 0, x: 0, y: 0, width: 0.1, height: 0.1 }],
          [[{ x: Number.POSITIVE_INFINITY, y: 0 }]],
        ),
      ).toEqual({
        ok: false,
        code: "ink_invalid_points",
        error: "Die Unterschrift enthält ungültige Punkte.",
      });
    });

    it("a PDF certified so that annotations are not permitted (DocMDP P 1 and 2, Table 254)", async () => {
      const notPermitted = {
        ok: false,
        code: "certified_no_annotation",
        error:
          "Das PDF ist so zertifiziert, dass keine Anmerkung dazukommen darf; eine Unterschrift würde die Zertifizierung ungültig machen.",
      };
      const field = [{ page: 0, x: 0, y: 0, width: 0.1, height: 0.1 }];
      expect(await refusal(await certified(formular, 1), field)).toEqual(notPermitted);
      expect(await refusal(await certified(formular), field)).toEqual(notPermitted);
      expect((await refusal(await certified(formular, 3), field)).ok).toBe(true);
    });
  });
});

describe("the pages as a reader shows them", () => {
  it("gives each page's size in points and its turn, for placing fields on a picture of it", async () => {
    // formular.pdf: zwei Seiten A4 hochkant; eine Seite 600 × 400 mit CropBox 50 50 550 350 (500 × 300),
    // um 90° gedreht: angezeigt 300 breit, 500 hoch.
    expect(await shownPages(formular)).toEqual({
      ok: true,
      value: [
        { width: 595, height: 842, rotation: 0 },
        { width: 595, height: 842, rotation: 0 },
      ],
    });
    expect(await shownPages(await rotatedPage(90, [50, 50, 500, 300]))).toEqual({
      ok: true,
      value: [{ width: 300, height: 500, rotation: 90 }],
    });
    expect(await shownPages(await rotatedPage(-90))).toEqual({
      ok: true,
      value: [{ width: 400, height: 600, rotation: 270 }],
    });
  });
});
