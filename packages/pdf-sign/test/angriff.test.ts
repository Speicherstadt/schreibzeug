import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFNumber, PDFString } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, SIGNATURE_BYTES, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";
import { formular, hasPoppler, tempFile } from "./pdfs";

/**
 * Angriffe aus der Sicherheitsprüfung von #166: pdf-lib liest die Datei von vorn nach hinten und
 * nimmt bei mehrfach definierten Objekten die letzte Fassung; ein Leser folgt den Querverweisen
 * (ISO 32000-1 7.5.6). Schriebe das Update pdf-libs Fassung neu, würde ein Inhalt signiert und
 * sichtbar, den der Leser vorher nicht gezeigt hat.
 */

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

/** Ein Inhalts-Stream, der den Text zeigt, mit seiner richtigen /Length. */
const content = (shown: string) => {
  const operators = `BT /F1 18 Tf 72 760 Td (${shown}) Tj ET`;
  return `<< /Length ${operators.length} >>\nstream\n${operators}\nendstream`;
};

/** Ein PDF mit Querverweistabelle; Objekt 6 steht in der Tabelle, aber keine Seite nutzt es. */
const vertrag = () => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    content("Preis 1000"),
    content("Preis 900000"),
  ];
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return ascii(out);
};

/** Eine zweite Fassung von Seite 4, die auf den anderen Inhalt zeigt. */
const shadowPage =
  "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 6 0 R >>\nendobj\n";

const hasPdftotext = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** Was ein Leser nach den Querverweisen anzeigt: Popplers pdftotext. */
const text = (pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "angriff-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8" });
};

const REFUSED = {
  ok: false,
  code: "xref_mismatch",
  error:
    "Das PDF enthält Objekte, die nicht seinen Querverweisen entsprechen; signiert würde etwas anderes, als ein Leser zeigt. Schreibzeug signiert es deshalb nicht.",
};

let anna: SigningIdentity;
let bernd: SigningIdentity;
let signedOnce: Uint8Array;

beforeAll(async () => {
  const identity = async (name: string) => {
    const read = await readIdentity(makeP12(name, "geheim"), "geheim");
    if (!read.ok) throw new Error(read.error);
    return read.value;
  };
  anna = await identity("Anna Berger");
  bernd = await identity("Bernd Krause");
  const once = await signPdf(vertrag(), anna, { date: new Date("2026-12-08T10:00:00Z") });
  if (!once.ok) throw new Error(once.error);
  signedOnce = once.value;
}, 120_000);

const signAgain = (pdf: Uint8Array) => signPdf(pdf, bernd, { date: new Date("2026-12-08T11:00:00Z") });

describe("Angriff: ein Objekt, auf das kein Querverweis zeigt", () => {
  it("signiert ein unverändertes PDF dieser Bauart", async () => {
    expect((await signAgain(signedOnce)).ok).toBe(true);
  });

  it("lehnt eine zweite Fassung der Seite hinter %%EOF ab", async () => {
    const manipuliert = new Uint8Array([...signedOnce, ...ascii(shadowPage)]);
    if (hasPdftotext || process.env.CI) expect(text(manipuliert)).toContain("Preis 1000");
    expect(await signAgain(manipuliert)).toEqual(REFUSED);
  });

  it("lehnt eine Fassung in einem Update ab, dessen Querverweis sie nicht nennt", async () => {
    const before = latin1(signedOnce);
    const prev = Number([...before.matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1]);
    const size = Number([...before.matchAll(/\/Size (\d+)/g)].at(-1)?.[1]);
    const xref = signedOnce.length + shadowPage.length;
    const update = `${shadowPage}xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size ${size} /Root 1 0 R /Prev ${prev} >>\nstartxref\n${xref}\n%%EOF\n`;
    const manipuliert = new Uint8Array([...signedOnce, ...ascii(update)]);
    if (hasPdftotext || process.env.CI) expect(text(manipuliert)).toContain("Preis 1000");
    expect(await signAgain(manipuliert)).toEqual(REFUSED);
  });

  it("lehnt einen zweiten Trailer hinter %%EOF ab, der auf einen anderen Katalog zeigt", async () => {
    const catalog =
      "7 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Size 8 /Root 7 0 R >>\n";
    expect(await signAgain(new Uint8Array([...signedOnce, ...ascii(catalog)]))).toEqual(REFUSED);
  });
});

describe("Angriff: ein PDF bringt selbst einen Platz für eine Signatur mit", () => {
  it("signiert im Signaturfeld, nicht im Platzhalter aus dem Trailer des PDFs", async () => {
    // Das Update übernimmt fremde Einträge des Trailers (7.5.6), hinter das Signaturwörterbuch.
    const star = `/${"*".repeat(10)}`;
    const decoy = `/Decoy << /ByteRange [ 0 ${star} ${star} ${star} ] /Contents <${"0".repeat(2 * SIGNATURE_BYTES)}> >>`;
    const plain = latin1(await (await PDFDocument.load(formular)).save({ useObjectStreams: false }));
    const at = plain.lastIndexOf("trailer\n<<") + "trailer\n<<".length;
    const pdf = ascii(`${plain.slice(0, at)}\n${decoy}${plain.slice(at)}`);

    const signed = await signPdf(pdf, anna, { date: new Date("2026-12-08T10:00:00Z"), reason: "Vertrag" });
    if (!signed.ok) throw new Error(signed.error);
    expect(checkSignatures(signed.value)).toMatchObject([{ reason: "Vertrag", intact: true }]);
    if (hasPoppler("pdfsig") || process.env.CI) {
      const shown = spawnSync("pdfsig", [tempFile(signed.value, "koeder.pdf")], { encoding: "utf8" }).stdout;
      expect(shown).toContain("Signature is Valid.");
      expect(shown).toContain("Total document signed");
    }
  });

  it("zeigt keine zweite gültige Signatur für eine /ByteRange, die das PDF vorausberechnet mitbringt", async () => {
    const signedWith = async (range: number[]) => {
      const doc = await PDFDocument.load(formular);
      const numbers = range.map((value) => PDFNumber.of(value));
      const padding = PDFString.of(" ".repeat(60 - range.join(" ").length));
      const decoy = { Reason: PDFString.of("Ich kaufe das Haus"), ByteRange: numbers, Padding: padding };
      doc.catalog.set(PDFName.of("Decoy"), doc.context.register(doc.context.obj(decoy)));
      const pdf = await doc.save({ useObjectStreams: false });
      const signed = await signPdf(pdf, anna, { date: new Date("2026-12-08T10:00:00Z") });
      if (!signed.ok) throw new Error(signed.error);
      return signed.value;
    };
    // Alle Längen stehen vor dem Signieren fest: Ein Probelauf mit gleich langem Köder nennt die Zahlen.
    const rehearsal = latin1(await signedWith([0, 1, 2, 3]));
    const range = [...rehearsal.matchAll(/\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\]/g)].at(-1)?.slice(1, 5);
    const signed = await signedWith(range?.map(Number) ?? []);

    expect(checkSignatures(signed).filter(({ intact }) => intact)).toMatchObject([{ reason: null }]);
  });
});
