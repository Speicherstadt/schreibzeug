import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const stream = (data: string) => `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
const page = (contents: number) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contents} 0 R >>`;
const OBJECTS: Record<number, string> = {
  1: "<< /Type /Catalog /Pages 2 0 R >>",
  2: "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
  3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  4: page(6),
  5: stream("BT /F1 18 Tf 72 760 Td (Preis 1000) Tj ET"),
  6: stream("BT /F1 18 Tf 72 760 Td (Preis 900000) Tj ET"),
  // Ein Stream, dessen Inhalt wie eine spätere Fassung von Seite 4 aussieht.
  8: stream(`\n4 0 obj\n${page(5)}\nendobj\n`),
};

/**
 * Linearisiert für Poppler (/L gleich der Länge), aber das Linearisierungs-Wörterbuch endet erst
 * hinter Byte 1024: Es gibt kein „endobj“ in den ersten 1024 Bytes, also kein P, und checkEntryPoints
 * prüft nichts. Poppler sucht die Querverweise dann bei 0, findet keine und rekonstruiert (PDFDoc.cc,
 * XRef::constructXRef): Dabei nimmt es die letzte Zeile „4 0 obj“, auch die im Inhalt von Stream 8,
 * und zeigt „Preis 1000“. startxref und pdf-lib nennen Seite 4 → „Preis 900000“. Nach dem Signieren
 * stimmt /L nicht mehr, Poppler folgt startxref.
 */
const linearisiertOhneEndobjAmAnfang = () => {
  let length = 0;
  let out = "";
  for (let round = 0; round < 6; round++) {
    const offsets: Record<number, number> = {};
    out = "%PDF-1.7\n";
    offsets[7] = out.length;
    out += `7 0 obj\n<< /Linearized 1 /L ${length} /Pad (${"x".repeat(1100)}) >>\nendobj\n`;
    for (const n of [1, 2, 3, 4, 5, 6, 8]) {
      offsets[n] = out.length;
      out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
    }
    const xref = out.length;
    out += `xref\n0 9\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${String(offsets[n]).padStart(10, "0")} 00000 n \n`).join("")}`;
    out += `trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    length = out.length;
  }
  return latin1(out);
};

const withPoppler = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return Boolean(process.env.CI);
  }
})();

/** Was Poppler zeigt. */
const text = (pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "runde7-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
};

describe("Runde 7: linearisiert ohne endobj in den ersten 1024 Bytes", () => {
  it("signiert nicht, was startxref zeigt, wenn Poppler die Datei rekonstruiert", async () => {
    const pdf = linearisiertOhneEndobjAmAnfang();
    if (withPoppler) {
      expect(text(pdf)).toContain("Preis 1000");
      expect(text(pdf)).not.toContain("Preis 900000");
    }
    const id = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
    if (!id.ok) throw new Error(id.error);
    const signed = await signPdf(pdf, id.value, { date: new Date("2026-12-08T11:00:00Z") });
    if (signed.ok && withPoppler) expect(text(signed.value)).not.toContain("Preis 900000");
    expect(signed).toMatchObject({ ok: false, code: "linearized" });
  }, 120_000);
});
