import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

/**
 * Wo ein Leser die Querverweise anders betritt als über das letzte startxref: ein linearisiertes PDF
 * (ISO 32000-1 Anhang F.3), ein Header nicht am Anfang, Daten hinter dem letzten %%EOF. Der Angriff
 * stammt aus der dritten Runde von sicherheit-pruefen in #166.
 */

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));

/** Die Ablehnung, für die die Oberfläche eine eigene Meldung hat. */
const LINEARIZED = { ok: false, code: "linearized" };

const REFUSED = {
  ok: false,
  code: "xref_mismatch",
  error:
    "Das PDF enthält Objekte, die nicht seinen Querverweisen entsprechen; signiert würde etwas anderes, als ein Leser zeigt. Schreibzeug signiert es deshalb nicht.",
};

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
const row = (offset: number) => `${String(offset).padStart(10, "0")} 00000 n \n`;
const table = (offsets: Record<number, number>) =>
  `xref\n0 8\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6, 7].map((n) => row(offsets[n] ?? 0)).join("")}`;

/**
 * Sieht linearisiert aus (Linearisierungs-Wörterbuch als erstes Objekt, /L gleich der Länge): Poppler
 * liest dann die Tabelle direkt danach, mit Seite 4 → „Preis 1000“. startxref am Ende zeigt auf eine
 * zweite Tabelle ohne /Prev, mit einer späteren Fassung von Seite 4 → „Preis 900000“; die ist auch
 * die letzte Fassung, die pdf-lib liest.
 */
const linearisiertMitZweiSichten = (
  header = "%PDF-1.7\n",
  linearization = (length: number) =>
    `7 0 obj\n<< /Linearized 1 /L ${length} /H [0 0] /O 4 /E 0 /N 1 /T 0 >>\nendobj\n`,
) => {
  let length = 0;
  let out = "";
  for (let round = 0; round < 5; round++) {
    const offsets: Record<number, number> = {};
    out = header;
    offsets[7] = out.length;
    out += linearization(length);
    const t1 = out.length;
    const placeholder = table({});
    out += `${placeholder}trailer\n<< /Size 8 /Root 1 0 R >>\n`;
    for (let n = 1; n <= 6; n++) {
      offsets[n] = out.length;
      out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
    }
    const shadow = out.length;
    out += `4 0 obj\n${page(6)}\nendobj\n`;
    const t2 = out.length;
    out += `${table({ ...offsets, 4: shadow })}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${t2}\n%%EOF\n`;
    out = out.slice(0, t1) + table(offsets) + out.slice(t1 + placeholder.length);
    length = out.length;
  }
  return ascii(out);
};

/**
 * Ein linearisiertes PDF nach Anhang F.3: Linearisierungs-Wörterbuch (7), danach die Tabelle der
 * ersten Seite für 7 und den Hinweis-Stream 8 mit /Prev auf die Haupttabelle (F.3.4), die Objekte,
 * am Ende die Haupttabelle für 0 bis 6 mit nur /Size, deren startxref auf die Tabelle der ersten
 * Seite zeigt (F.3.11). /T ist die Stelle vor dem ersten Eintrag der Haupttabelle (Tabelle F.1).
 * Mit `update` hängt ein Update eine zweite Fassung von Seite 4 an, dessen /Prev die Tabelle der
 * ersten Seite überspringt; „mitgezählt“ setzt /L auf die Länge mit dem Update (ein Angriff),
 * „alt“ lässt /L bei der Länge davor (wie nach jedem Update eines linearisierten PDFs).
 */
const linearisiert = (update?: "mitgezählt" | "alt", writeL = (length: number) => String(length)) => {
  let [length, firstPage, main, hint] = [0, 0, 0, 0];
  let out = "";
  for (let round = 0; round < 6; round++) {
    const offsets: Record<number, number> = {};
    out = "%PDF-1.7\n";
    const lin = out.length;
    const tAt = main + "xref\n0 7".length;
    out += `7 0 obj\n<< /Linearized 1 /L ${writeL(length)} /H [${hint} 40] /O 4 /E ${main} /N 1 /T ${tAt} >>\nendobj\n`;
    firstPage = out.length;
    out += `xref\n7 2\n${row(lin)}${row(hint)}trailer\n<< /Size 9 /Prev ${main} /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`;
    for (let n = 1; n <= 5; n++) {
      offsets[n] = out.length;
      out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
    }
    offsets[6] = out.length;
    out += `6 0 obj\nnull\nendobj\n`;
    hint = out.length;
    out += `8 0 obj\n${stream("x")}\nendobj\n`;
    main = out.length;
    out += `xref\n0 7\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => row(offsets[n] ?? 0)).join("")}`;
    out += `trailer\n<< /Size 7 >>\nstartxref\n${firstPage}\n%%EOF\n`;
    const before = out.length;
    if (update) {
      const page4 = out.length;
      out += `4 0 obj\n${page(6)}\nendobj\n`;
      const update = out.length;
      out += `xref\n4 1\n${row(page4)}trailer\n<< /Size 9 /Root 1 0 R /Prev ${main} >>\nstartxref\n${update}\n%%EOF\n`;
    }
    length = update === "alt" ? before : out.length;
  }
  return ascii(out);
};

/**
 * Die Tabelle in einem String des Linearisierungs-Wörterbuchs: Poppler sucht das erste „endobj“ ohne
 * Lexer und findet es im String, /L steht hinter Byte 1024 (Fülltext). Sonst wie oben: Poppler zeigt
 * „Preis 1000“, startxref führt zu „Preis 900000“.
 */
const tabelleImString = () => {
  let [length, previous] = [0, {} as Record<number, number>];
  let out = "";
  for (let round = 0; round < 6; round++) {
    const offsets: Record<number, number> = {};
    out = "%PDF-1.7\n";
    const hidden = `${table(previous)}trailer\n<< /Size 8 /Root 1 0 R >>\n`;
    offsets[7] = out.length;
    out += `7 0 obj\n<< /Linearized 1 /X (endobj\n${hidden}) /Pad (${" ".repeat(1200)}) /L ${length} >>\nendobj\n`;
    for (let n = 1; n <= 6; n++) {
      offsets[n] = out.length;
      out += `${n} 0 obj\n${OBJECTS[n]}\nendobj\n`;
    }
    const shadow = out.length;
    out += `4 0 obj\n${page(6)}\nendobj\n`;
    const xref = out.length;
    out += `${table({ ...offsets, 4: shadow })}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    [length, previous] = [out.length, offsets];
  }
  return ascii(out);
};

const hasPoppler = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const withPoppler = hasPoppler || Boolean(process.env.CI);

const poppler = (tool: string, pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "einstieg-")), "a.pdf");
  writeFileSync(file, pdf);
  return execFileSync(tool, tool === "pdftotext" ? [file, "-"] : [file], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
};

let bernd: SigningIdentity;
beforeAll(async () => {
  const read = await readIdentity(makeP12("Bernd Krause", "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  bernd = read.value;
}, 120_000);

const sign = (pdf: Uint8Array) => signPdf(pdf, bernd, { date: new Date("2026-12-08T11:00:00Z") });

describe("Angriff über die Tabelle eines linearisierten PDFs", () => {
  it("signiert nicht, was startxref zeigt, wenn ein Leser die Tabelle am Anfang liest", async () => {
    const pdf = linearisiertMitZweiSichten();
    if (withPoppler) {
      expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
      expect(poppler("pdftotext", pdf)).not.toContain("Preis 900000");
    }
    const signed = await sign(pdf);
    if (signed.ok && withPoppler) expect(poppler("pdftotext", signed.value)).not.toContain("Preis 900000");
    expect(signed).toMatchObject(LINEARIZED);
  });

  // Vierte Runde von sicherheit-pruefen: Ein Lexer überspringt Kommentare (7.2.3), ein Regex auf den
  // Bytes nicht; der Kommentar sah wie das erste Objekt aus.
  it("signiert nicht, wenn ein Kommentar „%0 0 obj“ vor dem Linearisierungs-Wörterbuch steht", async () => {
    const pdf = linearisiertMitZweiSichten("%PDF-1.7\n%0 0 obj\n");
    if (withPoppler) {
      expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
      expect(poppler("pdftotext", pdf)).not.toContain("Preis 900000");
    }
    expect(await sign(pdf)).toMatchObject(LINEARIZED);
  });

  // Fünfte Runde: Poppler liest „+7“ als Zahl und „#7a“ als „z“ (Lexer.cc), ein Abgleich der
  // Schreibweise nicht. Die Regel hängt an keiner Schreibweise.
  it("signiert nicht, wenn das Wörterbuch „+7 0 obj“ und „/Lineari#7aed“ schreibt", async () => {
    const pdf = linearisiertMitZweiSichten(
      "%PDF-1.7\n",
      (length) => `+7 0 obj\n<< /Lineari#7aed 1 /L ${length} /H [0 0] /O 4 /E 0 /N 1 /T 0 >>\nendobj\n`,
    );
    if (withPoppler) expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
    expect(await sign(pdf)).toMatchObject(LINEARIZED);
  });

  it("signiert nicht, wenn die Tabelle in einem String steht und /L hinter Byte 1024", async () => {
    const pdf = tabelleImString();
    expect(latin1(pdf).indexOf("/L ")).toBeGreaterThan(1024);
    if (withPoppler) {
      expect(poppler("pdfinfo", pdf)).toMatch(/Optimized:\s+yes/);
      expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
    }
    expect(await sign(pdf)).toMatchObject(LINEARIZED);
  });
});

describe("Kommentare in einer Querverweistabelle (7.2.3)", () => {
  const xref = latin1(formular).lastIndexOf("xref\n0 10\n");

  it("liest den Trailer hinter einem Kommentar, nicht den im Kommentar", async () => {
    // Vor dem echten Trailer: ein Kommentar, der wie ein Trailer aussieht. startxref zeigt weiter auf xref.
    const text = latin1(formular);
    const at = text.indexOf("trailer", xref);
    const pdf = ascii(
      `${text.slice(0, at)}% trailer << /Size 10 /Root 1 0 R /Falsch (ja) >>\n${text.slice(at)}`,
    );
    const signed = await sign(pdf);
    if (!signed.ok) throw new Error(signed.error);
    expect(latin1(signed.value.subarray(pdf.length))).not.toContain("/Falsch");
  });

  it("liest alle Unterabschnitte, auch hinter einem Kommentar", async () => {
    // Die zehn Einträge in zwei Unterabschnitten zu fünf, dazwischen ein Kommentar.
    const text = latin1(formular);
    const entries = xref + "xref\n0 10\n".length;
    const split = `${text.slice(xref, xref + 5)}0 5\n${text.slice(entries, entries + 100)}% Abschnitt\n5 5\n${text.slice(entries + 100)}`;
    const pdf = ascii(text.slice(0, xref) + split);
    const signed = await sign(pdf);
    if (!signed.ok) throw new Error(signed.error);
    expect((await checkSignatures(signed.value))[0]?.intact).toBe(true);
    if (withPoppler) expect(poppler("pdftotext", signed.value)).toContain("Auftragsformular");
  });
});

describe("ein linearisiertes PDF nach Anhang F.3", () => {
  it("signiert es zweimal, und der Leser zeigt danach dasselbe", async () => {
    const pdf = linearisiert();
    if (withPoppler) {
      expect(poppler("pdfinfo", pdf)).toMatch(/Optimized:\s+yes/);
      expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
    }
    const once = await sign(pdf);
    if (!once.ok) throw new Error(once.error);
    const twice = await sign(once.value);
    if (!twice.ok) throw new Error(twice.error);
    expect((await checkSignatures(twice.value)).map((check) => check.intact)).toEqual([true, true]);
    if (withPoppler) expect(poppler("pdftotext", twice.value)).toContain("Preis 1000");
  });

  it("lehnt es ab, wenn startxref nicht auf die Tabelle der ersten Seite zeigt", async () => {
    const pdf = linearisiert("mitgezählt");
    if (withPoppler) {
      expect(poppler("pdftotext", pdf)).toContain("Preis 1000");
      expect(poppler("pdftotext", pdf)).not.toContain("Preis 900000");
    }
    expect(await sign(pdf)).toMatchObject(LINEARIZED);
  });

  it("lehnt auch ein gewöhnliches PDF ab, in dem die Dateilänge zufällig als Zahl steht", async () => {
    // Der Preis der Regel: Was hinter dem ersten endobj steht, prüft sie nicht. Mit einer Zahl daneben
    // wird signiert.
    let [length, out] = [0, ""];
    for (let round = 0; round < 5; round++) {
      const offsets: number[] = [];
      // Ein Kommentar macht die Datei länger: Eine kurze Länge wie 595 stünde schon in der /MediaBox.
      out = `%PDF-1.7\n%${"-".repeat(500)}\n`;
      for (let n = 1; n <= 5; n++) {
        offsets.push(out.length);
        out += `${n} 0 obj\n${n === 3 ? `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Zahl ${length} >>` : OBJECTS[n]}\nendobj\n`;
      }
      const at = out.length;
      out += `xref\n0 6\n0000000000 65535 f \n${offsets.map(row).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
      length = out.length;
    }
    expect(out).toContain(` ${out.length} `);
    expect(await sign(ascii(out))).toMatchObject(LINEARIZED);
    const other = out.replace(`/Zahl ${out.length} `, `/Zahl ${"9".repeat(String(out.length).length)} `);
    expect(other).not.toContain(String(other.length));
    expect((await sign(ascii(other))).ok).toBe(true);
  });

  // Wie Poppler /L liest (poppler-24.02.0): als Int-Token, mit „+“ und führenden Nullen; ein Punkt
  // macht ein Real, ein Minus in der Mitte beendet die Zahl (Lexer.cc, Zahlenzweig von getObj), und
  // Dict::lookupInt nimmt nur Int (Dict.cc:222–232, Object.h:318).
  it("lehnt es ab, wenn /L als „+000…“ geschrieben ist", async () => {
    const pdf = linearisiert("mitgezählt", (length) => `+000${length}`);
    if (withPoppler) expect(poppler("pdfinfo", pdf)).toMatch(/Optimized:\s+yes/);
    expect(await sign(pdf)).toMatchObject(LINEARIZED);
  });

  it("signiert es, wenn /L ein Real ist oder ein Minus in der Mitte hat: Poppler liest es nicht linearisiert", async () => {
    for (const writeL of [
      (n: number) => `${n}.0`,
      (n: number) => `${String(n).slice(0, 2)}-${String(n).slice(2)}`,
    ]) {
      const pdf = linearisiert("mitgezählt", writeL);
      if (withPoppler) expect(poppler("pdfinfo", pdf)).toMatch(/Optimized:\s+no/);
      expect((await sign(pdf)).ok).toBe(true);
    }
  });

  it("signiert ein PDF, das die Dateilänge nur in einem Namen trägt (kein Int-Token)", async () => {
    let [length, out] = [0, ""];
    for (let round = 0; round < 5; round++) {
      const offsets: number[] = [];
      out = `%PDF-1.7\n%${"-".repeat(500)}\n`;
      for (let n = 1; n <= 5; n++) {
        offsets.push(out.length);
        out += `${n} 0 obj\n${n === 3 ? `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-${length} >>` : OBJECTS[n]}\nendobj\n`;
      }
      const at = out.length;
      out += `xref\n0 6\n0000000000 65535 f \n${offsets.map(row).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
      length = out.length;
    }
    expect(out).toContain(`Helvetica-${out.length} `);
    expect((await sign(ascii(out))).ok).toBe(true);
  });

  it("signiert es mit einem Update, nach dem /L nicht mehr stimmt", async () => {
    const pdf = linearisiert("alt");
    const shown = withPoppler ? poppler("pdftotext", pdf) : "";
    const signed = await sign(pdf);
    if (!signed.ok) throw new Error(signed.error);
    if (withPoppler) expect(poppler("pdftotext", signed.value)).toBe(shown);
  });
});

describe("Header und Ende", () => {
  it("lehnt einen Header ab, der nicht am Anfang steht (Acrobat rechnet die Offsets dann ab dort)", async () => {
    // Gleich lang, die Offsets bleiben: Header und Binär-Kommentar (zusammen 15 Bytes) rücken um zwei
    // Leerzeichen nach hinten, der Kommentar verliert zwei Bytes.
    const text = latin1(formular);
    expect(text.slice(0, 10)).toBe("%PDF-1.7\n%");
    expect(await sign(ascii(`  %PDF-1.7\n%${text.slice(12)}`))).toEqual(REFUSED);
  });

  it("lehnt Daten hinter dem letzten %%EOF ab, Leerraum nach 7.2.2 nicht", async () => {
    expect(await sign(new Uint8Array([...formular, ...ascii("% danach\n")]))).toEqual(REFUSED);
    // Kein Leerraum in PDF: NBSP (0xA0) und VT (0x0B); Leerraum: NUL, HT, LF, FF, CR, SP (Tabelle 1).
    for (const byte of [0xa0, 0x0b]) expect(await sign(new Uint8Array([...formular, byte]))).toEqual(REFUSED);
    expect((await sign(new Uint8Array([...formular, 0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]))).ok).toBe(true);
  });
});
