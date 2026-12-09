import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addInkSignature, readIdentity, type SigningIdentity, signPdf } from "../src";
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
};
const table = (offsets: Record<number, number>) =>
  `xref\n0 8\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => `${String(offsets[n] ?? 0).padStart(10, "0")} 00000 n \n`).join("")}0000000000 00001 f \n`;

/**
 * Ein Linearisierungs-Wörterbuch, dessen /L nicht die jetzige Länge ist, sondern die nach dem
 * Signieren: Vorher liest Poppler über startxref (Seite 4 → „Preis 1000“, die letzte Fassung, auch
 * für pdf-lib), checkEntryPoints findet die Länge nicht. Nach dem Signieren stimmt /L, und Poppler
 * liest die Tabelle hinter dem ersten endobj (Seite 4 → „Preis 900000“). Die Länge nach dem Signieren
 * ist vorhersehbar: Der Platz für die Signatur ist fest, Datum und /ID haben feste Länge, nur Name,
 * Grund und Ort des Signierenden zählen.
 */
const mitL = (l: number) => {
  const offsets: Record<number, number> = {};
  let out = "%PDF-1.7\n";
  out += `7 0 obj\n<< /Linearized 1 /L ${l} /H [0 0] /O 4 /E 0 /N 1 /T 0 >>\nendobj\n`;
  const t1 = out.length;
  const placeholder = table({});
  out += `${placeholder}trailer\n<< /Size 8 /Root 1 0 R >>\n`;
  for (let n = 1; n <= 6; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
  }
  const evil = offsets[4] ?? 0;
  const good = out.length;
  out += `4 0 obj\n${page(5)}\nendobj\n`;
  const t2 = out.length;
  out += `${table({ ...offsets, 4: good })}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${t2}\n%%EOF\n`;
  return latin1(out.slice(0, t1) + table({ ...offsets, 4: evil }) + out.slice(t1 + placeholder.length));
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
  const file = join(mkdtempSync(join(tmpdir(), "runde8-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
};

const date = new Date("2026-12-08T11:00:00Z");
const sign = async (pdf: Uint8Array, who: SigningIdentity) => {
  const signed = await signPdf(pdf, who, { date });
  return signed.ok ? signed.value : null;
};

describe("Runde 8: /L gleich der Länge nach dem Signieren", () => {
  it("signiert nicht so, dass Poppler danach eine andere Tabelle liest", async () => {
    const id = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
    if (!id.ok) throw new Error(id.error);
    // Der Angreifer rechnet die Länge vorher aus, hier mit derselben Identität.
    let l = 0;
    // Mit dem Schutz lehnt signPdf genau bei der richtigen Länge ab; dann bleibt die vorige.
    for (let round = 0; round < 5; round++) l = (await sign(mitL(l), id.value))?.length ?? l;
    const pdf = mitL(l);
    if (withPoppler) {
      expect(text(pdf)).toContain("Preis 1000");
      expect(text(pdf)).not.toContain("Preis 900000");
    }
    const signed = await sign(pdf, id.value);
    if (signed && withPoppler) {
      expect(signed.length).toBe(l);
      expect(text(signed)).not.toContain("Preis 900000");
    }
    expect(await signPdf(pdf, id.value, { date })).toMatchObject({ ok: false, code: "linearized" });
  }, 120_000);

  it("setzt auch keine gezeichnete Unterschrift so, dass Poppler danach eine andere Tabelle liest", async () => {
    // Derselbe Aufbau, nur trifft der Angreifer die Länge nach dem Update der Unterschrift in Feldern:
    // Jedes inkrementelle Update muss sein Ergebnis prüfen, nicht nur das Signieren.
    const field = [{ page: 0, x: 0.1, y: 0.1, width: 0.3, height: 0.1 }];
    const strokes = [
      [
        { x: 0, y: 0 },
        { x: 100, y: 20 },
      ],
    ];
    const ink = (pdf: Uint8Array) => addInkSignature(pdf, field, { strokes, author: "Clara Diehl", date });
    let l = 0;
    for (let round = 0; round < 5; round++) {
      const inked = await ink(mitL(l));
      l = inked.ok ? inked.value.length : l;
    }
    const pdf = mitL(l);
    const inked = await ink(pdf);
    if (inked.ok && withPoppler) expect(text(inked.value)).not.toContain("Preis 900000");
    expect(inked).toMatchObject({ ok: false, code: "linearized" });
  });

  it("lässt sich von den Zahlen der /ByteRange nicht täuschen: nur ihre Summe ist die Länge", async () => {
    const id = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
    if (!id.ok) throw new Error(id.error);
    const formular = new Uint8Array(
      readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")),
    );
    for (let i = 0; i < 20; i++) {
      const signed = await signPdf(formular, id.value, { date, reason: "x".repeat(i) });
      if (!signed.ok) throw new Error(signed.error);
      const text = new TextDecoder("latin1").decode(signed.value);
      const range = (/\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\]/.exec(text) ?? []).slice(1).map(Number);
      const [, , start = 0, rest = 0] = range;
      expect(start + rest).toBe(signed.value.length);
      expect(range.every((n) => n < signed.value.length)).toBe(true);
    }
  }, 120_000);
});
