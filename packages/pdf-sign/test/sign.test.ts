import { readFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { checkSignatures, MAX_SIGNATURES, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const details = { reason: "Auftrag bestätigt", location: "Bühl", date: new Date("2026-10-24T18:30:00Z") };

let p12: Uint8Array;
let identity: SigningIdentity;

beforeAll(async () => {
  p12 = makeP12("Anna Berger", "geheim");
  const read = await readIdentity(p12, "geheim");
  if (!read.ok) throw new Error(read.error);
  identity = read.value;
}, 60_000);

const signed = async (changes: Partial<typeof details> = {}, who = identity) => {
  const result = await signPdf(formular, who, { ...details, ...changes });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** An entry of the signature dictionary as a PDF reader reads it. */
const signatureEntry = async (pdf: Uint8Array, key: string) => {
  const doc = await PDFDocument.load(pdf);
  const signature = doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .find((object) => object instanceof PDFDict && object.get(PDFName.of("Type")) === PDFName.of("Sig"));
  const value = signature instanceof PDFDict ? signature.lookup(PDFName.of(key)) : undefined;
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
};

describe("readIdentity", () => {
  it("reads key and certificate and names the signer", () => {
    expect(identity.name).toBe("Anna Berger");
  });

  it("says when the password is wrong", async () => {
    const read = await readIdentity(p12, "falsch");
    expect(read).toEqual({
      ok: false,
      code: "wrong_password",
      error: "Das Passwort passt nicht zur Zertifikatsdatei.",
    });
  });

  it("says when the file is no certificate", async () => {
    const read = await readIdentity(new Uint8Array([1, 2, 3]), "geheim");
    // `detail`: what the certificate library said, for the interface's own sentence around it.
    expect(read).toMatchObject({
      ok: false,
      code: "certificate_unreadable",
      detail: expect.stringMatching(/\S/),
      error: expect.stringContaining("Die Zertifikatsdatei lässt sich nicht lesen:"),
    });
  });
});

describe("signPdf and checkSignatures", () => {
  it("signs the whole file and the signature holds", async () => {
    const pdf = await signed();
    expect(await checkSignatures(pdf)).toEqual([
      {
        signer: "Anna Berger",
        signedAt: details.date,
        reason: "Auftrag bestätigt",
        location: "Bühl",
        issuer: "Anna Berger",
        selfSigned: true,
        intact: true,
        coversWholeFile: true,
        problem: null,
      },
    ]);
  });

  it("keeps the PDF readable, its pages and its form", async () => {
    const pdf = await PDFDocument.load(await signed());
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getForm().getTextField("name")).toBeTruthy();
  });

  it("notices a change to the signed bytes", async () => {
    const pdf = await signed();
    const text = new TextDecoder("latin1").decode(pdf);
    const changed = pdf.slice();
    changed[text.indexOf("Auftragsformular")] = "B".charCodeAt(0);
    const [check] = await checkSignatures(changed);
    expect(check?.intact).toBe(false);
    expect(check?.problem).toBe("Das PDF wurde nach dem Signieren verändert.");
  });

  it("notices what was added after signing", async () => {
    const pdf = await signed();
    const appended = new Uint8Array([...pdf, ...new TextEncoder().encode("\n% später\n")]);
    const [check] = await checkSignatures(appended);
    expect(check?.intact).toBe(true);
    expect(check?.coversWholeFile).toBe(false);
  });

  it("keeps parentheses and backslashes in the reason and location", async () => {
    const pdf = await signed({ reason: "Punkt 1) erledigt", location: "Pfad C:\\Akten (alt" });
    expect(await signatureEntry(pdf, "Reason")).toBe("Punkt 1) erledigt");
    expect((await checkSignatures(pdf))[0]).toMatchObject({
      reason: "Punkt 1) erledigt",
      location: "Pfad C:\\Akten (alt",
      intact: true,
    });
  });

  it("keeps a signer's name and a reason beyond Latin-1", async () => {
    const pdf = await signed({ reason: "Zgoda – Łódź" }, { ...identity, name: "Łukasz Dvořák" });
    expect(await signatureEntry(pdf, "Name")).toBe("Łukasz Dvořák");
    expect((await checkSignatures(pdf))[0]?.reason).toBe("Zgoda – Łódź");
  });

  it("reads a signature whose DER ends in a zero byte", async () => {
    const pdf = await signed();
    const text = new TextDecoder("latin1").decode(pdf);
    const [, start = 0, end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
    const { asn1, util } = forge;
    const der = util.hexToBytes(text.slice(start + 1, end - 1));
    // node-forge takes options here, though its types say a boolean: the zeros after the DER stay.
    const message = asn1.fromDer(der, { parseAllBytes: false } as unknown as boolean);
    const child = (node: forge.asn1.Asn1, index: number) =>
      (node.value as forge.asn1.Asn1[]).at(index) as forge.asn1.Asn1;
    // ContentInfo → [0] SignedData → signerInfos → the SignerInfo. An unsigned attribute after the
    // signature (RFC 2315 9.2) ending in 0x00 leaves it valid, as a signature value ending in 0x00
    // does about once in 256 signatures.
    const signerInfo = child(child(child(child(message, 1), 0), -1), 0);
    const universal = (type: number, value: string | forge.asn1.Asn1[]) =>
      asn1.create(asn1.Class.UNIVERSAL, type, Array.isArray(value), value);
    (signerInfo.value as forge.asn1.Asn1[]).push(
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 1, true, [
        universal(asn1.Type.SEQUENCE, [
          universal(asn1.Type.OID, asn1.oidToDer("1.2.3.4").getBytes()),
          universal(asn1.Type.SET, [universal(asn1.Type.OCTETSTRING, "\0")]),
        ]),
      ]),
    );
    const hex = util.bytesToHex(asn1.toDer(message).getBytes());
    expect(hex.endsWith("00")).toBe(true);
    const changed = pdf.slice();
    changed.set(new TextEncoder().encode(hex.padEnd(end - start - 2, "0")), start + 1);
    expect((await checkSignatures(changed))[0]).toMatchObject({ intact: true, problem: null });
  });

  it("takes the time from /M when signingTime is no date", async () => {
    const pdf = await signed();
    const text = new TextDecoder("latin1").decode(pdf);
    const [, start = 0, end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
    const { asn1, util } = forge;
    const message = asn1.fromDer(util.hexToBytes(text.slice(start + 1, end - 1)), {
      parseAllBytes: false,
    } as unknown as boolean);
    const child = (node: forge.asn1.Asn1, index: number) =>
      (node.value as forge.asn1.Asn1[]).at(index) as forge.asn1.Asn1;
    const universal = (type: number, value: string | forge.asn1.Asn1[]) =>
      asn1.create(asn1.Class.UNIVERSAL, type, Array.isArray(value), value);
    // signedAttrs of the SignerInfo, plus a signingTime (RFC 5652 11.3) with a 13th month.
    const attributes = child(child(child(child(child(message, 1), 0), -1), 0), 3);
    (attributes.value as forge.asn1.Asn1[]).push(
      universal(asn1.Type.SEQUENCE, [
        universal(asn1.Type.OID, asn1.oidToDer("1.2.840.113549.1.9.5").getBytes()),
        universal(asn1.Type.SET, [universal(asn1.Type.UTCTIME, "261324120000Z")]),
      ]),
    );
    const hex = util.bytesToHex(asn1.toDer(message).getBytes());
    const changed = pdf.slice();
    changed.set(new TextEncoder().encode(hex.padEnd(end - start - 2, "0")), start + 1);
    // An invalid Date would throw where the interface and read_pdf format it.
    expect((await checkSignatures(changed))[0]).toMatchObject({ signedAt: details.date, intact: false });
  });

  it("refuses anything but zero padding after the signature, and reads the reason only from signed bytes", async () => {
    const pdf = await signed();
    const text = new TextDecoder("latin1").decode(pdf);
    const [, , end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
    const plant = async (planted: string) => {
      const changed = pdf.slice();
      changed.set(new TextEncoder().encode(planted), end - 1 - planted.length);
      return (await checkSignatures(changed))[0];
    };
    expect(await plant("1")).toMatchObject({
      intact: false,
      problem: "Neben der Signatur stehen ungeprüfte Daten.",
    });
    expect(await plant("/Reason (Gefälscht)")).toMatchObject({ intact: false, reason: "Auftrag bestätigt" });
  });

  it("checks only ByteRanges a signer writes, and only a bounded number of them", async () => {
    const junk = new TextEncoder().encode(
      `%PDF-1.7\n${"<</ByteRange[0 0 99999999 0]/Reason(x)>>\n".repeat(5000)}%%EOF`,
    );
    const started = performance.now();
    const checks = await checkSignatures(junk);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(checks).toHaveLength(MAX_SIGNATURES);
    expect(checks.every((check) => !check.intact && check.reason === null)).toBe(true);
  });

  it("reads dictionaries with many strings without an end in linear time, and none of them counts", async () => {
    const gap = "<00>";
    const reasons = `${"/Reason(".repeat(40_000)}>>`;
    const ranges = (gapStart: number, size: number) =>
      `/ByteRange [0 ${gapStart} ${gapStart + gap.length} ${size - gapStart - gap.length}]`.padEnd(60);
    const head = "%PDF-1.7\n<<";
    const gapStart = head.length + MAX_SIGNATURES * 60;
    const size = gapStart + gap.length + reasons.length;
    const pdf = new TextEncoder().encode(
      head + ranges(gapStart, size).repeat(MAX_SIGNATURES) + gap + reasons,
    );
    const started = performance.now();
    const checks = await checkSignatures(pdf);
    // Linear sind es Millisekunden, quadratisch Minuten.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(checks.map(({ reason }) => reason)).toEqual(Array(MAX_SIGNATURES).fill(null));
  });

  // Ein Backslash vor einem Zeilenende setzt die Zeichenkette fort (ISO 32000-1, 7.3.4.2).
  it.each([
    ["LF", "\n"],
    ["CR", "\r"],
    ["CR LF", "\r\n"],
  ])("reads a reason that goes on in the next line, after %s", async (_, end) => {
    const head = `%PDF-1.7\n<</Reason(Auftrag \\${end}best\\344tigt \\(1\\) C:\\\\${end}D)`;
    const range = `/ByteRange [0 ${head.length + 60} ${head.length + 64} 2]`.padEnd(60);
    const pdf = new TextEncoder().encode(`${head}${range}<00>>>`);
    const [check] = await checkSignatures(pdf);
    expect(check?.reason?.replace(/\r\n?/g, "\n")).toBe("Auftrag bestätigt (1) C:\\\nD");
  });

  it("refuses a ByteRange that reaches beyond the file", async () => {
    const pdf = await signed();
    // The last length as nines of the same width: the range now ends past the end of the file.
    const text = new TextDecoder("latin1")
      .decode(pdf)
      .replace(
        /(\/ByteRange \[0 \d+ \d+ )(\d+)\]/,
        (_, head: string, last: string) => `${head}${"9".repeat(last.length)}]`,
      );
    const [check] = await checkSignatures(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    expect(check).toMatchObject({ intact: false, problem: "Die Signatur lässt sich nicht lesen." });
  });

  it("finds no signature in an unsigned PDF", async () => {
    expect(await checkSignatures(formular)).toEqual([]);
  });

  /** Ein PDF mit der Signatur aus `signed`, je Zahl in `ranges` an eigener Stelle und so oft genannt, dahinter `tail`. */
  const withSignatures = async (ranges: number[], tail: number): Promise<Uint8Array> => {
    const text = new TextDecoder("latin1").decode(await signed());
    const contents = /\/Contents\s*(<[0-9a-fA-F]+>)/.exec(text)?.[1] ?? "";
    const named = (start: number, size: number) =>
      `/ByteRange [0 ${start} ${start + contents.length} ${size - start - contents.length}]`.padEnd(60);
    const lengths = ranges.map((times) => 2 + times * 60 + contents.length + 3);
    const head = "%PDF-1.7\n";
    const end = head.length + lengths.reduce((sum, length) => sum + length, 0);
    const pdf = new Uint8Array(end + tail);
    const dictionaries = ranges.map((times, at) => {
      const start =
        head.length + lengths.slice(0, at).reduce((sum, length) => sum + length, 0) + 2 + times * 60;
      return `<<${named(start, pdf.length).repeat(times)}${contents}>>\n`;
    });
    pdf.set(new TextEncoder().encode(head + dictionaries.join("")));
    return pdf;
  };

  it("checks many signatures of a large PDF without keeping the thread busy", {
    timeout: 120_000,
  }, async () => {
    const pdf = await withSignatures(Array(8).fill(1), 20 * 1024 * 1024);
    const started = performance.now();
    const checks = await checkSignatures(pdf);
    // In JavaScript gerechnet waren es rund 9 Sekunden, in denen der Thread nichts anderes tat.
    expect(performance.now() - started).toBeLessThan(4_000);
    expect(checks.map(({ problem }) => problem)).toEqual(
      Array(8).fill("Das PDF wurde nach dem Signieren verändert."),
    );
  });

  it("reads the same bytes once, however many signatures name them", async () => {
    const digest = vi.spyOn(crypto.subtle, "digest");
    const pdf = await withSignatures([5, 1], 1_000);
    digest.mockClear();
    expect(await checkSignatures(pdf)).toHaveLength(6);
    expect(digest).toHaveBeenCalledTimes(2);
    digest.mockRestore();
  });
});
