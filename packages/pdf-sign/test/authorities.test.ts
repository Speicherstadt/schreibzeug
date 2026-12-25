import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, signPdf } from "../src";
import { openssl, tempDir } from "./openssl";
import { formular, hasPoppler, signatureParts, tempFile } from "./pdfs";

/**
 * Wer das Zertifikat ausgestellt hat und womit (#278): Unterschrieben wird mit RSA, die Stellen darüber
 * dürfen andere Schlüssel haben. Alle Zertifikate der Datei stehen unverändert in der Signatur
 * (ETSI EN 319 142-1, 6.3 b).
 */

const RSA = ["-newkey", "rsa:2048"];
const EC = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256"];
const PSS = ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:32"];
const AUTHORITY = ["-addext", "basicConstraints=critical,CA:true"];
const PERSON = ["-addext", "basicConstraints=critical,CA:false"];

let dir: string;

/** Stellt ein Zertifikat aus, selbst signiert oder von einer Stelle, die es schon gibt. */
const issue = (name: string, key: string[], extensions: string[], by?: string, options: string[] = []) => {
  const issuer = by ? ["-CA", `${by}.pem`, "-CAkey", `${by}.key`] : [];
  openssl(
    dir,
    ...["req", "-x509", ...key, "-nodes", "-sha256", "-subj", `/CN=${name}`, "-days", "3650", ...extensions],
    ...[...issuer, ...options, "-keyout", `${name}.key`, "-out", `${name}.pem`],
  );
};

/** Die PKCS#12-Datei dieser Person mit ihrer Kette. */
const fileOf = (name: string, chain: string[]): Uint8Array => {
  writeFileSync(join(dir, "chain.pem"), chain.map((one) => readFileSync(join(dir, `${one}.pem`))).join("\n"));
  openssl(
    dir,
    ...["pkcs12", "-export", "-in", `${name}.pem`, "-inkey", `${name}.key`, "-passout", "pass:geheim"],
    ...[...(chain.length > 0 ? ["-certfile", "chain.pem"] : []), "-out", `${name}.p12`],
  );
  return new Uint8Array(readFileSync(join(dir, `${name}.p12`)));
};

const signedBy = async (name: string, chain: string[]): Promise<Uint8Array> => {
  const identity = await readIdentity(fileOf(name, chain), "geheim");
  if (!identity.ok) throw new Error(identity.error);
  const signed = await signPdf(formular, identity.value, { date: new Date() });
  if (!signed.ok) throw new Error(signed.error);
  return signed.value;
};

const blocks = (pem: string) => [...pem.matchAll(/-----BEGIN[^-]+-----[^-]+-----END[^-]+-----/g)].map(String);

beforeAll(() => {
  dir = tempDir();
  issue("EC-Wurzel", EC, AUTHORITY);
  issue("RSA-Wurzel", RSA, AUTHORITY);
  issue("EC-Zwischenstelle", EC, AUTHORITY, "EC-Wurzel");
  issue("RSA-Zwischenstelle", RSA, AUTHORITY, "EC-Wurzel");
  issue("Anna", RSA, PERSON, "EC-Wurzel");
  issue("Bernd", RSA, PERSON, "RSA-Zwischenstelle");
  issue("Clara", RSA, PERSON, "EC-Zwischenstelle");
  issue("Doris", RSA, PERSON, "RSA-Wurzel", PSS);
  issue("Emil", EC, PERSON, "EC-Wurzel");
}, 60_000);

describe.each([
  ["Anna", ["EC-Wurzel"]],
  ["Bernd", ["RSA-Zwischenstelle", "EC-Wurzel"]],
  ["Clara", ["EC-Zwischenstelle", "EC-Wurzel"]],
  ["Doris", ["RSA-Wurzel"]],
])("a certificate with an RSA key: %s, issued by %s", (name, chain) => {
  let pdf: Uint8Array;
  beforeAll(async () => {
    pdf = await signedBy(name, chain);
  });

  it("signs, and OpenSSL finds the way to the root in the signature alone", () => {
    const { cms, data } = signatureParts(pdf);
    writeFileSync(join(dir, "sig.der"), cms);
    writeFileSync(join(dir, "data"), data);
    openssl(
      dir,
      ...["cms", "-verify", "-cades", "-binary", "-inform", "DER", "-in", "sig.der", "-content", "data"],
      ...["-CAfile", `${chain.at(-1)}.pem`, "-purpose", "any", "-out", "verified"],
    );
    expect(checkSignatures(pdf)).toMatchObject([{ signer: name, issuer: chain[0], intact: true }]);
  });

  it("puts all certificates of the file into the signature, unchanged", () => {
    writeFileSync(join(dir, "sig.der"), signatureParts(pdf).cms);
    const inside = blocks(openssl(dir, "pkcs7", "-inform", "DER", "-in", "sig.der", "-print_certs"));
    const issued = [name, ...chain].flatMap((one) => blocks(readFileSync(join(dir, `${one}.pem`), "utf8")));
    expect(inside.sort()).toEqual(issued.sort());
  });

  // In der CI Pflicht (der Job unit installiert poppler-utils).
  it.skipIf(!hasPoppler("pdfsig") && !process.env.CI)("satisfies Poppler's pdfsig", () => {
    const shown = execFileSync("pdfsig", [tempFile(pdf, "signiert.pdf")], { encoding: "utf8" });
    expect(shown).toContain("Signature Validation: Signature is Valid.");
  });
});

it("a file with an EC key is still refused", async () => {
  expect(await readIdentity(fileOf("Emil", ["EC-Wurzel"]), "geheim")).toMatchObject({
    ok: false,
    code: "no_rsa_key",
  });
});

it("a file whose certificates do not belong to the key is still refused", async () => {
  // `-nocerts` lässt auch das eigene Zertifikat weg.
  openssl(
    dir,
    ...["pkcs12", "-export", "-nocerts", "-inkey", "Anna.key", "-passout", "pass:geheim", "-out", "ohne.p12"],
  );
  expect(await readIdentity(new Uint8Array(readFileSync(join(dir, "ohne.p12"))), "geheim")).toMatchObject({
    ok: false,
    code: "no_certificate",
  });
});
