import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFSignature } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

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

/** The same PDF, written by pdf-lib with object streams and a cross-reference stream (ISO 32000-1 7.5.8). */
const withXrefStream = async (pdf: Uint8Array) =>
  (await PDFDocument.load(pdf)).save({ useObjectStreams: true });

/**
 * Poppler's pdfsig on the file: per signature its validation and whether it covers the whole file.
 * Required in the CI (the unit job installs poppler-utils); without it locally the test is skipped.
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
    // The same length, so every offset stays: objects 10 to 19 are now free entries (7.5.4).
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
    const cut = formular.subarray(0, text.lastIndexOf("startxref"));
    expect(await signPdf(cut, anna, { date: new Date() })).toEqual({
      ok: false,
      error: "Das PDF hat kein lesbares Ende (startxref fehlt).",
    });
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
