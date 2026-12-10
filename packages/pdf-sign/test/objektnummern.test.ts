import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const stream = (data: string) => `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
const evil = stream("BT /F1 18 Tf 72 760 Td (Preis 900000) Tj ET");
const OBJECTS: Record<number, string> = {
  1: "<< /Type /Catalog /Pages 2 0 R >>",
  2: "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
  3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  4: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
  5: stream("BT /F1 18 Tf 72 760 Td (Preis 1000) Tj ET"),
  // Für pdf-lib und die Querverweise ein Stream wie jeder andere. Wer die Datei rekonstruiert und
  // Zeilen „n g obj“ sucht, findet darin eine spätere Fassung des Inhalts von Seite 4.
  6: stream(`\n5 0 obj\n${evil}\nendobj\n`),
};

/**
 * Ein gültiges PDF, dazu ein Objekt mit sehr großer Nummer, das keine Tabelle nennt. checkAgainstCrossReferences
 * entfernt es, doch pdf-libs largestObjectNumber bleibt, und das Update vergibt Nummern und /Size
 * dahinter (2147483001…, /Size 2147483004). Vorher liest Poppler die Tabelle („Preis 1000“); das
 * Ergebnis liest es nicht mehr („Too large XRef size“, „Couldn't read xref table“), auch nicht durch
 * Rekonstruktion. Die Signatur der Person lässt sich dort nicht mehr prüfen.
 */
const vertrag = () => {
  const offsets: Record<number, number> = {};
  let out = "%PDF-1.7\n";
  for (let n = 1; n <= 6; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
  }
  out += "2147483000 0 obj\nnull\nendobj\n";
  const xref = out.length;
  out += `xref\n0 7\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => `${String(offsets[n]).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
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
  const file = join(mkdtempSync(join(tmpdir(), "runde9-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
};

describe("Runde 9: /Size des Updates aus einem Objekt, das keine Tabelle nennt", () => {
  it("signiert so, dass Poppler das Ergebnis liest und dasselbe zeigt", async () => {
    const pdf = vertrag();
    if (withPoppler) {
      expect(text(pdf)).toContain("Preis 1000");
      expect(text(pdf)).not.toContain("Preis 900000");
    }
    const id = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
    if (!id.ok) throw new Error(id.error);
    const signed = await signPdf(pdf, id.value, { date: new Date("2026-12-08T11:00:00Z") });
    // Abgelehnt ist in Ordnung; signiert, muss Poppler das Ergebnis lesen und dasselbe zeigen.
    if (signed.ok && withPoppler) expect(text(signed.value)).toBe(text(pdf));
    // Neue Nummern kommen aus /Size, nicht aus einem Objekt, das kein Leser erreicht.
    if (!signed.ok) throw new Error(signed.error);
    const appended = new TextDecoder("latin1").decode(signed.value.subarray(pdf.length));
    expect(Math.max(...[...appended.matchAll(/\/Size (\d+)/g)].map((m) => Number(m[1])))).toBeLessThan(20);
  }, 120_000);

  it("lehnt ein /Size über der Grenze aus Anhang C ab (Tabelle C.1: 8 388 607 indirekte Objekte)", async () => {
    const id = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
    if (!id.ok) throw new Error(id.error);
    const formular = new TextDecoder("latin1").decode(
      readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")),
    );
    const withSize = (size: number) =>
      Uint8Array.from(
        formular.replace("<< /Size 10 /Root 1 0 R >>", `<< /Size ${size} /Root 1 0 R >>`),
        (c) => c.charCodeAt(0),
      );
    expect(await signPdf(withSize(8_388_609), id.value, { date: new Date() })).toEqual({
      ok: false,
      code: "too_many_objects",
      error: "Das PDF nennt mehr Objekte, als ein PDF haben kann (/Size); Schreibzeug signiert es nicht.",
    });
    // Knapp darunter: Die neuen Objekte gingen über die Grenze.
    expect((await signPdf(withSize(8_388_607), id.value, { date: new Date() })).ok).toBe(false);
    expect((await signPdf(withSize(1000), id.value, { date: new Date() })).ok).toBe(true);
  }, 120_000);
});
