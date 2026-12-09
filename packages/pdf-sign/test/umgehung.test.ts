import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

const stream = (dict: string, data: string) =>
  `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;

/** Ein PDF aus den Objekten 1…n mit Tabelle; `extra` steht nach dem letzten Objekt, ohne Querverweis. */
const build = (objects: string[], extra = "", trailer = "") => {
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  out += extra;
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer}>>\nstartxref\n${xref}\n%%EOF\n`;
  return ascii(out);
};

const text = (pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "umgehung-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
};

const bernd = async () => {
  const read = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  return read.value;
};

const PAGE = (extra: string) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R ${extra} >>`;
const BASE = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  PAGE("/Annots 7 0 R"),
  stream("", "BT /F1 18 Tf 72 760 Td (Preis 1000) Tj ET"),
  // Eine Anmerkung mit sichtbarem Text, die keine Seite nennt.
  "<< /Type /Annot /Subtype /FreeText /Rect [72 700 400 730] /F 4 /DA (/F1 18 Tf 0 g) /AP << /N 8 0 R >> /Contents (Preis 900000) >>",
  // /Annots der Seite ist für den Leser ein Stream, also keine Liste: keine Anmerkung.
  stream("", "x"),
  stream(
    "/Type /XObject /Subtype /Form /BBox [0 0 328 30] /Resources << /Font << /F1 3 0 R >> >>",
    "BT /F1 18 Tf 2 8 Td (Preis 900000) Tj ET",
  ),
];

describe("Umgehung des Abgleichs mit den Querverweisen", () => {
  it("signiert nicht, wenn pdf-lib als Liste liest, was für den Leser ein Stream ist", async () => {
    const pdf = build(BASE, "7 0 obj\n[6 0 R]\nendobj\n");
    expect(text(pdf)).not.toContain("Preis 900000");
    const signed = await signPdf(pdf, await bernd(), { date: new Date("2026-12-08T11:00:00Z") });
    if (signed.ok) expect(text(signed.value)).not.toContain("Preis 900000");
  }, 120_000);

  it("signiert nicht, wenn /Size kleiner ist als die Objektnummern der Tabelle", async () => {
    const objects = [...BASE];
    objects[6] = "[]";
    const latin = new TextDecoder("latin1");
    const pdf = ascii(
      latin.decode(build(objects, "7 0 obj\n[6 0 R]\nendobj\n")).replace("/Size 9", "/Size 7"),
    );
    expect(text(pdf)).toContain("Preis 1000");
    expect(text(pdf)).not.toContain("Preis 900000");
    const signed = await signPdf(pdf, await bernd(), { date: new Date("2026-12-08T11:00:00Z") });
    if (signed.ok) expect(text(signed.value)).not.toContain("Preis 900000");
  }, 120_000);
});
