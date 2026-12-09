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
  4: page(5),
  5: stream("BT /F1 18 Tf 72 760 Td (Preis 1000) Tj ET"),
  6: stream("BT /F1 18 Tf 72 760 Td (Preis 900000) Tj ET"),
};
/** Querverweis-Stream, unkomprimiert, /W [1 4 2], für die Objekte 0…8; 7 und 8 frei. */
const xrefStreamData = (offsets: Record<number, number>) => {
  const row = (type: number, a: number, b: number) =>
    String.fromCharCode(
      type,
      (a >>> 24) & 255,
      (a >>> 16) & 255,
      (a >>> 8) & 255,
      a & 255,
      (b >>> 8) & 255,
      b & 255,
    );
  let data = row(0, 0, 65535);
  for (let n = 1; n <= 6; n++) data += row(1, offsets[n] ?? 0, 0);
  return data + row(0, 0, 1) + row(0, 0, 1);
};
const table = (offsets: Record<number, number>) =>
  `xref\n0 9\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => `${String(offsets[n] ?? 0).padStart(10, "0")} 00000 n \n`).join("")}0000000000 00001 f \n0000000000 00001 f \n`;

/**
 * Linearisiert für Poppler (/L gleich der Länge). Hinter dem ersten „endobj“ steht ein
 * Querverweis-Stream, geschrieben „8 0obj“: Popplers Lexer liest eine Zahl nur bis zur letzten
 * Ziffer, also „8 0 obj“; der Tokenizer in xref.ts liest „0obj“ als ein Token und hält es nicht für
 * Querverweise. Er nennt Seite 4 → „Preis 1000“. startxref zeigt auf eine Tabelle am Ende mit einer
 * späteren Fassung von Seite 4 → „Preis 900000“. Objekte 7 und 8 sind in beiden Sichten frei.
 */
const linearisiertMitXrefStream = () => {
  let length = 0;
  let out = "";
  for (let round = 0; round < 6; round++) {
    const offsets: Record<number, number> = {};
    out = "%PDF-1.7\n";
    out += `7 0 obj\n<< /Linearized 1 /L ${length} /H [0 0] /O 4 /E 0 /N 1 /T 0 >>\nendobj\n`;
    const t1 = out.length;
    const placeholder = xrefStreamData({});
    const t1Head = `8 0obj\n<< /Type /XRef /Size 9 /W [1 4 2] /Root 1 0 R /Length ${placeholder.length} >>\nstream\n`;
    out += `${t1Head}${placeholder}\nendstream\nendobj\n`;
    for (let n = 1; n <= 6; n++) {
      offsets[n] = out.length;
      out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
    }
    const shadow = out.length;
    out += `4 0 obj\n${page(6)}\nendobj\n`;
    const t2 = out.length;
    out += `${table({ ...offsets, 4: shadow })}trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n${t2}\n%%EOF\n`;
    const dataAt = t1 + t1Head.length;
    out = out.slice(0, dataAt) + xrefStreamData(offsets) + out.slice(dataAt + placeholder.length);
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
  const file = join(mkdtempSync(join(tmpdir(), "runde6-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
};

describe("Runde 6: Querverweise hinter dem ersten endobj, die nur Popplers Lexer erkennt", () => {
  it("signiert nicht, wenn dort „8 0obj“ mit einem Querverweis-Stream steht", async () => {
    const pdf = linearisiertMitXrefStream();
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
