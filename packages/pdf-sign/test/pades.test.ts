import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";
import { openssl, tempDir } from "./openssl";
import { formular } from "./pdfs";

/**
 * Die Signatur nach PAdES, Stufe B-B (ETSI EN 319 142-1 V1.2.1, 6.3, Tabelle 1), geprüft mit OpenSSL
 * (`cms -verify -cades` verlangt das Attribut signing-certificate-v2 und vergleicht es mit dem
 * Zertifikat) und am Aufbau der Datei.
 */

const date = new Date("2026-12-24T10:15:00Z");
let anna: SigningIdentity;
/** Annas Schlüssel mit einem Zertifikat auf einen anderen Namen, wie es eine fremde Stelle ausstellen kann. */
let mallory: forge.pki.Certificate;

beforeAll(async () => {
  const read = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  anna = read.value;
  mallory = certificateFor("Mallory", anna.certificate.publicKey as forge.pki.rsa.PublicKey);
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
});

const certificateFor = (name: string, publicKey: forge.pki.rsa.PublicKey) => {
  const issuer = forge.pki.rsa.generateKeyPair({ bits: 2048 });
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = publicKey;
  certificate.serialNumber = "77";
  certificate.validity.notBefore = new Date("2026-01-01T00:00:00Z");
  certificate.validity.notAfter = new Date("2036-01-01T00:00:00Z");
  certificate.setSubject([{ name: "commonName", value: name }]);
  certificate.setIssuer([{ name: "commonName", value: "Fremde Stelle" }]);
  certificate.sign(issuer.privateKey, forge.md.sha256.create());
  return certificate;
};

const sign = async (identity: SigningIdentity) => {
  const signed = await signPdf(formular, identity, { date });
  if (!signed.ok) throw new Error(signed.error);
  return signed.value;
};

const latin1 = (pdf: Uint8Array) => new TextDecoder("latin1").decode(pdf);

/** Die Lücke in /ByteRange und was sie umgibt, unabhängig von pdf-sign gelesen. */
const partsOf = (pdf: Uint8Array) => {
  const text = latin1(pdf);
  const [, start = 0, end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
  const hex = text.slice(start + 1, end - 1);
  // Die Länge nennt der äußere Kopf: 30 82 LL LL.
  const length = 4 + Number.parseInt(hex.slice(4, 8), 16);
  return {
    cms: new Uint8Array(Buffer.from(hex.slice(0, 2 * length), "hex")),
    data: Buffer.concat([pdf.subarray(0, start), pdf.subarray(end)]),
    start,
    end,
  };
};

const verifyWithOpenssl = (pdf: Uint8Array) => {
  const dir = tempDir();
  const { cms, data } = partsOf(pdf);
  writeFileSync(join(dir, "sig.der"), cms);
  writeFileSync(join(dir, "data"), data);
  // Annas Zertifikat ist selbst signiert, also seine eigene Wurzel; es hat keinen Zweck für S/MIME.
  writeFileSync(join(dir, "anna.pem"), forge.pki.certificateToPem(anna.certificate));
  openssl(
    dir,
    ...["cms", "-verify", "-cades", "-binary", "-inform", "DER", "-in", "sig.der", "-content", "data"],
    ...["-CAfile", "anna.pem", "-purpose", "any", "-out", "verified"],
  );
  return openssl(dir, "asn1parse", "-inform", "DER", "-in", "sig.der");
};

describe("a signature after PAdES (ETSI EN 319 142-1)", () => {
  it("names the format and the claimed time in the signature dictionary, and no certificate", async () => {
    const text = latin1(await sign(anna));
    expect(text).toContain("/SubFilter /ETSI.CAdES.detached");
    expect(text).not.toContain("adbe.pkcs7");
    expect(text).toContain("/M (D:20261224101500Z)");
    expect(text).not.toMatch(/\/Cert\b/);
  });

  it("satisfies OpenSSL as CAdES, with the attributes of Table 1 and without signing-time", async () => {
    const structure = verifyWithOpenssl(await sign(anna));
    for (const attribute of ["contentType", "messageDigest", "id-smime-aa-signingCertificateV2"]) {
      expect(structure).toContain(`:${attribute}`);
    }
    expect(structure).not.toContain(":signingTime");
  });

  it("is DER with a chain too: the certificates in the order of a SET OF, the signer found by its number", async () => {
    // Je Reihenfolge der Kette einmal: Eine davon steht im SET OF (X.690 11.6) vor dem Zertifikat der Person.
    const others = ["Zwischenstelle", "A"].map((name) =>
      certificateFor(name, forge.pki.rsa.generateKeyPair({ bits: 1024 }).publicKey),
    );
    const pdf = await sign({ ...anna, chain: others });
    verifyWithOpenssl(pdf);
    const { asn1 } = forge;
    const der = Buffer.from(partsOf(pdf).cms).toString("latin1");
    const nodes = (node: forge.asn1.Asn1) => node.value as forge.asn1.Asn1[];
    const signedData = nodes(nodes(asn1.fromDer(der))[1] as forge.asn1.Asn1)[0] as forge.asn1.Asn1;
    const certificates = nodes(nodes(signedData)[3] as forge.asn1.Asn1).map((node) =>
      Buffer.from(asn1.toDer(node).getBytes(), "latin1"),
    );
    expect(certificates).toHaveLength(3);
    expect(certificates).toEqual([...certificates].sort(Buffer.compare));
    expect(checkSignatures(pdf)[0]).toMatchObject({ signer: "Anna Berger", intact: true });
  });

  it("holds without WebCrypto too, as in a browser without HTTPS", async () => {
    vi.stubGlobal("crypto", undefined);
    const pdf = await sign(anna);
    vi.unstubAllGlobals();
    verifyWithOpenssl(pdf);
  });

  it("is read back with its claimed time from /M", async () => {
    expect(checkSignatures(await sign(anna))).toMatchObject([
      { signer: "Anna Berger", signedAt: date, intact: true, coversWholeFile: true, problem: null },
    ]);
  });

  it("gives no time when /M names a day that does not exist (ISO 32000-1, 7.9.4: months 01 to 12)", async () => {
    // Gleich lang; ein ungültiges Date ließe Ansicht und MCP beim Formatieren werfen.
    const text = latin1(await sign(anna)).replace("(D:20261224101500Z)", "(D:20261324101500Z)");
    const [check] = checkSignatures(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    expect(check).toMatchObject({ signer: "Anna Berger", signedAt: null });
  });

  it("still reads the signatures from before, adbe.pkcs7.detached with signing-time, here from OpenSSL", async () => {
    // Beide Namen sind gleich lang, also bleibt /ByteRange richtig.
    const text = latin1(await sign(anna)).replace("/ETSI.CAdES.detached", "/adbe.pkcs7.detached");
    const pdf = Uint8Array.from(text, (char) => char.charCodeAt(0));
    const { data, start, end } = partsOf(pdf);
    const dir = tempDir();
    writeFileSync(join(dir, "data"), data);
    writeFileSync(join(dir, "anna.pem"), forge.pki.certificateToPem(anna.certificate));
    writeFileSync(join(dir, "anna.key"), forge.pki.privateKeyToPem(anna.key));
    const before = Math.floor(Date.now() / 1000) * 1000;
    openssl(
      dir,
      ...["cms", "-sign", "-binary", "-md", "sha256", "-in", "data", "-outform", "DER", "-out", "sig.der"],
      ...["-signer", "anna.pem", "-inkey", "anna.key"],
    );
    const hex = readFileSync(join(dir, "sig.der")).toString("hex");
    pdf.set(new TextEncoder().encode(hex.padEnd(end - start - 2, "0")), start + 1);
    const [check] = checkSignatures(pdf);
    expect(check).toMatchObject({ signer: "Anna Berger", intact: true, coversWholeFile: true });
    // Die Zeit kommt aus dem signierten Attribut, nicht aus /M (24.12.2026, 10:15).
    expect(check?.signedAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(check?.signedAt).not.toEqual(date);
  });

  it("does not take another certificate for the same key: the signed attribute names the right one", async () => {
    const pdf = await sign(anna);
    const { asn1 } = forge;
    const { cms, start, end } = partsOf(pdf);
    const message = asn1.fromDer(Buffer.from(cms).toString("latin1"));
    const nodes = (node: forge.asn1.Asn1 | undefined) => node?.value as forge.asn1.Asn1[];
    const signedData = nodes(nodes(message)[1])[0];
    const certificates = nodes(signedData)[3];
    const signerInfo = nodes(nodes(signedData)[4])[0];
    if (!certificates || !signerInfo) throw new Error("Aufbau unerwartet.");
    const swapped = forge.pki.certificateToAsn1(mallory);
    certificates.value = [swapped];
    // Der Verweis des SignerInfo ist nicht signiert, also passt ihn der Angreifer mit an.
    const tbs = nodes(nodes(swapped)[0]);
    nodes(signerInfo)[1] = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      tbs[3] as forge.asn1.Asn1,
      tbs[1] as forge.asn1.Asn1,
    ]);
    const hex = forge.util.bytesToHex(asn1.toDer(message).getBytes());
    const changed = pdf.slice();
    changed.set(new TextEncoder().encode(hex.padEnd(end - start - 2, "0")), start + 1);
    expect(checkSignatures(changed)[0]).toMatchObject({
      intact: false,
      problem: "Die Signatur passt nicht zum Zertifikat.",
    });
  });
});
