import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFNumber, PDFSignature } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const fromLatin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
/** formular.pdf mit anderem Trailer; der Trailer steht nach der Tabelle, kein Offset verschiebt sich. */
const withTrailer = (trailer: string) =>
  fromLatin1(latin1(formular).replace("<< /Size 10 /Root 1 0 R >>", trailer));

let anna: SigningIdentity;
let bernd: SigningIdentity;

const identity = async (name: string) => {
  const read = await readIdentity(makeP12(name, "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  return read.value;
};

beforeAll(async () => {
  anna = await identity("Anna Berger");
  bernd = await identity("Bernd Krause");
}, 120_000);

const sign = async (pdf: Uint8Array, who: SigningIdentity, reason: string) => {
  const result = await signPdf(pdf, who, { reason, date: new Date("2026-12-08T10:00:00Z") });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Dasselbe PDF, von pdf-lib mit Objekt-Streams und Querverweis-Stream geschrieben (ISO 32000-1 7.5.8). */
const withXrefStream = async (pdf: Uint8Array) =>
  (await PDFDocument.load(pdf)).save({ useObjectStreams: true });

/**
 * Popplers pdfsig über die Datei: je Signatur, ob sie gilt und ob sie die ganze Datei abdeckt. In
 * der CI Pflicht (der Job unit installiert poppler-utils); lokal ohne pdfsig übersprungen.
 */
const hasPdfsig = (() => {
  try {
    execFileSync("pdfsig", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const pdfsig = (pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "pdfsig-")), "signiert.pdf");
  writeFileSync(file, pdf);
  return execFileSync("pdfsig", [file], { encoding: "utf8" })
    .split(/^Signature #\d+:$/m)
    .slice(1)
    .map((block) => ({
      valid: block.includes("Signature Validation: Signature is Valid."),
      total: /^\s*- Total document signed$/m.test(block),
    }));
};

describe("signing incrementally (ISO 32000-1 7.5.6)", () => {
  it("leaves the bytes before the signature as they were", async () => {
    const once = await sign(formular, anna, "Angebot");
    expect(once.subarray(0, formular.length)).toEqual(formular);
    const twice = await sign(once, bernd, "Angenommen");
    expect(twice.subarray(0, once.length)).toEqual(once);
  });

  it("signs a signed PDF again, and both signatures hold", async () => {
    const twice = await sign(await sign(formular, anna, "Angebot"), bernd, "Angenommen");
    expect(checkSignatures(twice)).toMatchObject([
      { signer: "Anna Berger", reason: "Angebot", intact: true, coversWholeFile: false, problem: null },
      { signer: "Bernd Krause", reason: "Angenommen", intact: true, coversWholeFile: true, problem: null },
    ]);
  });

  it("keeps the PDF readable, with its form and one field per signature", async () => {
    const twice = await PDFDocument.load(await sign(await sign(formular, anna, "A"), bernd, "B"));
    expect(twice.getPageCount()).toBe(2);
    const fields = twice.getForm().getFields();
    expect(fields.filter((field) => field instanceof PDFSignature)).toHaveLength(2);
    expect(twice.getForm().getTextField("name")).toBeTruthy();
  });

  it("appends to a PDF with a cross-reference stream in kind, without xref and trailer", async () => {
    const original = await withXrefStream(formular);
    const once = await sign(original, anna, "Angebot");
    const twice = await sign(once, bernd, "Angenommen");
    const appended = latin1(twice.subarray(original.length));
    expect(appended).toContain("/Type /XRef");
    expect(appended).not.toMatch(/\bxref\s|\btrailer\b/);
    expect(checkSignatures(twice).map((check) => check.intact)).toEqual([true, true]);
    expect((await PDFDocument.load(twice)).getPageCount()).toBe(2);
  });

  it("numbers new objects from the previous /Size on, past free entries", async () => {
    // Gleich lang, also bleibt jeder Offset: die Objekte 10 bis 19 sind jetzt freie Einträge (7.5.4).
    const text = latin1(formular);
    expect(text).toContain("/Size 10 ");
    const widened = Uint8Array.from(text.replace("/Size 10 ", "/Size 20 "), (char) => char.charCodeAt(0));
    const appended = latin1((await sign(widened, anna, "A")).subarray(widened.length));
    const numbers = [...appended.matchAll(/^(\d+) 0 obj/gm)].map((match) => Number(match[1]));
    expect(numbers.filter((number) => number >= 20)).toHaveLength(2);
    expect(numbers.filter((number) => number >= 10 && number < 20)).toEqual([]);
    expect(appended).toMatch(/\/Size 22\b/);
  });

  it("refuses a PDF without a cross-reference section to append to", async () => {
    const text = latin1(formular);
    const refused = { ok: false, error: "Das Ende des PDFs (startxref) lässt sich nicht lesen." };
    const cut = formular.subarray(0, text.lastIndexOf("startxref"));
    expect(await signPdf(cut, anna, { date: new Date() })).toEqual(refused);
    // startxref zeigt ein Byte vor "xref": weder Tabelle noch Querverweis-Stream (7.5.4, 7.5.8).
    const offset = Number(/startxref\s+(\d+)/.exec(text)?.[1]);
    const astray = fromLatin1(text.replace(`startxref\n${offset}`, `startxref\n${offset - 1}`));
    expect(await signPdf(astray, anna, { date: new Date() })).toEqual(refused);
  });

  it.skipIf(!hasPdfsig && !process.env.CI)("satisfies Poppler's pdfsig, twice signed", async () => {
    const twice = await sign(await sign(formular, anna, "Angebot"), bernd, "Angenommen");
    expect(pdfsig(twice)).toEqual([
      { valid: true, total: false },
      { valid: true, total: true },
    ]);
    const streamed = await sign(await sign(await withXrefStream(formular), anna, "A"), bernd, "B");
    expect(pdfsig(streamed)).toEqual([
      { valid: true, total: false },
      { valid: true, total: true },
    ]);
  });
});

describe("the PDFs in test-files", () => {
  // Die Prüfung gegen die Querverweise (xref.ts) darf keine gewöhnliche Datei ablehnen: jede, wie
  // sie ist und mit Objekt-Streams geschrieben, zweimal signiert.
  for (const name of ["formular.pdf", "anhang.pdf", "rechnung.pdf"]) {
    it(`signs ${name} twice, as it is and with object streams`, async () => {
      const original = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files", name)));
      for (const pdf of [original, await withXrefStream(original)]) {
        const twice = await sign(await sign(pdf, anna, "A"), bernd, "B");
        expect(checkSignatures(twice).map((check) => check.intact)).toEqual([true, true]);
      }
    });
  }
});

describe("what the update carries over and what it refuses", () => {
  it("keeps every entry of the previous trailer and changes only the second /ID (7.5.6, 14.4)", async () => {
    const id = "<00112233445566778899AABBCCDDEEFF>";
    const original = withTrailer(`<< /Size 10 /Root 1 0 R /ID [${id} ${id}] /Schreibzeug (bleibt) >>`);
    const appended = latin1((await sign(original, anna, "A")).subarray(original.length));
    const trailer = appended.slice(appended.lastIndexOf("trailer"));
    expect(trailer).toContain("/Schreibzeug (bleibt)");
    const [first, second] = [
      ...(/\/ID\s*\[\s*(<[0-9A-Fa-f]+>)\s*(<[0-9A-Fa-f]+>)/.exec(trailer) ?? []),
    ].slice(1);
    expect(first?.toUpperCase()).toBe(id);
    expect(second?.toUpperCase()).not.toBe(id);
    expect(trailer.match(/\/Prev\b/g)).toHaveLength(1);
  });

  /**
   * formular.pdf linearisiert aufgebaut wie ISO 32000-1 F.3, Beispiele 3 und 11 (ohne Hinweis-Stream):
   * startxref zeigt auf die Tabelle der ersten Seite am Anfang, deren Trailer /Root und /ID trägt; der
   * Trailer der Haupttabelle am Ende hat nur /Size (F.3.11).
   */
  const linearized = (id: string) => {
    const text = latin1(formular);
    const body = text.slice(text.indexOf("1 0 obj"), text.indexOf("xref"));
    const pad = (n: number) => String(n).padStart(10, "0");
    const build = (length: number, firstEntry: number, mainXref: number) => {
      const head = "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n";
      const dictionary = `10 0 obj\n<< /Linearized 1 /L ${pad(length)} /H [0 0] /O 4 /E 0 /N 2 /T ${pad(firstEntry)} >>\nendobj\n`;
      const firstPage = `xref\n10 1\n${pad(head.length)} 00000 n \ntrailer\n<< /Size 11 /Prev ${pad(mainXref)} /Root 1 0 R /ID [${id} ${id}] >>\nstartxref\n0\n%%EOF\n`;
      const bodyAt = head.length + dictionary.length + firstPage.length;
      const entries = Array.from(
        { length: 9 },
        (_, n) => `${pad(bodyAt + body.indexOf(`${n + 1} 0 obj`))} 00000 n \n`,
      );
      const main = `xref\n0 10\n0000000000 65535 f \n${entries.join("")}trailer\n<< /Size 10 >>\nstartxref\n${head.length + dictionary.length}\n%%EOF\n`;
      return { text: head + dictionary + firstPage + body + main, mainXref: bodyAt + body.length };
    };
    const draft = build(0, 0, 0);
    const final = build(draft.text.length, draft.mainXref + "xref\n0 10\n".length, draft.mainXref);
    return { pdf: fromLatin1(final.text), firstPageXref: final.text.indexOf("xref") };
  };

  it("carries over the trailer of the section startxref points to, as in a linearized PDF (7.5.6, F.3.11)", async () => {
    const id = "<00112233445566778899AABBCCDDEEFF>";
    const { pdf, firstPageXref } = linearized(id);
    const appended = latin1((await sign(pdf, anna, "A")).subarray(pdf.length));
    const trailer = appended.slice(appended.lastIndexOf("trailer"));
    expect(trailer).toMatch(/\/Root 1 0 R\b/);
    expect(trailer).toMatch(new RegExp(`/Prev ${firstPageXref}\\b`));
    expect(/\/ID\s*\[\s*(<[0-9A-Fa-f]+>)/.exec(trailer)?.[1]?.toUpperCase()).toBe(id);
  });

  it("leaves the entries only a cross-reference stream has to its own section", async () => {
    const original = await withXrefStream(formular);
    const appended = latin1((await sign(original, anna, "A")).subarray(original.length));
    const dictionary = appended.slice(appended.lastIndexOf("/Type /XRef") - 200);
    expect(dictionary.match(/\/W\b/g)).toHaveLength(1);
    expect(dictionary.match(/\/Index\b/g)).toHaveLength(1);
    expect(dictionary).not.toMatch(/\/Filter\b/);
  });

  /** formular.pdf, zertifiziert mit DocMDP (12.8.2.2), P wie angegeben (ohne P gilt 2). */
  const certified = async (p?: number) => {
    const doc = await PDFDocument.load(formular);
    const params = doc.context.obj({ Type: "TransformParams", V: PDFName.of("1.2") });
    if (p !== undefined) params.set(PDFName.of("P"), PDFNumber.of(p));
    const signature = doc.context.register(
      doc.context.obj({
        Type: "Sig",
        Reference: [doc.context.obj({ Type: "SigRef", TransformMethod: "DocMDP", TransformParams: params })],
      }),
    );
    doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: signature }));
    return doc.save({ useObjectStreams: false });
  };

  it("refuses a PDF certified so that no change is permitted (DocMDP P 1)", async () => {
    expect(await signPdf(await certified(1), anna, { date: new Date() })).toEqual({
      ok: false,
      error:
        "Das PDF ist so zertifiziert, dass es nicht mehr geändert werden darf; eine weitere Signatur würde die Zertifizierung ungültig machen.",
    });
  });

  it("signs a PDF whose certification permits signing (DocMDP P 2, the default)", async () => {
    expect((await signPdf(await certified(), anna, { date: new Date() })).ok).toBe(true);
    expect((await signPdf(await certified(2), anna, { date: new Date() })).ok).toBe(true);
  });

  it("refuses entries from /Size on, which readers treat differently (Table 15)", async () => {
    // Objekt 9 steht in der Tabelle, aber /Size 9 sagt, es fehlt; Poppler liest es trotzdem.
    expect(await signPdf(withTrailer("<< /Size 9 /Root 1 0 R >>"), anna, { date: new Date() })).toEqual({
      ok: false,
      error:
        "Das PDF enthält Objekte, die nicht seinen Querverweisen entsprechen; signiert würde etwas anderes, als ein Leser zeigt. Schreibzeug signiert es deshalb nicht.",
    });
  });

  it("refuses an encrypted PDF with a message of its own", async () => {
    const encrypted = withTrailer("<< /Size 10 /Root 1 0 R /Encrypt 1 0 R >>");
    expect(await signPdf(encrypted, anna, { date: new Date() })).toEqual({
      ok: false,
      error: "Das PDF ist verschlüsselt; Schreibzeug kann es nicht signieren.",
    });
  });
});
