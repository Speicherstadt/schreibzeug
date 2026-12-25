import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, signPdf } from "../src";
import {
  type Asn1,
  asn1Null,
  child,
  children,
  content,
  explicit,
  objectId,
  octets,
  sequence,
  toDer,
} from "../src/asn1";
import { fromBinary, toBinary } from "../src/bytes";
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

const signWith = async (p12: Uint8Array): Promise<Uint8Array> => {
  const identity = await readIdentity(p12, "geheim");
  if (!identity.ok) throw new Error(identity.error);
  const signed = await signPdf(formular, identity.value, { date: new Date() });
  if (!signed.ok) throw new Error(signed.error);
  return signed.value;
};

/** Prüft die Signatur mit OpenSSL gegen eine Wurzel; wirft, wenn sie nicht gilt. */
const verify = (pdf: Uint8Array, root: string) => {
  const { cms, data } = signatureParts(pdf);
  writeFileSync(join(dir, "sig.der"), cms);
  writeFileSync(join(dir, "data"), data);
  openssl(
    dir,
    ...["cms", "-verify", "-cades", "-binary", "-inform", "DER", "-in", "sig.der", "-content", "data"],
    ...["-CAfile", `${root}.pem`, "-purpose", "any", "-out", "verified"],
  );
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
    pdf = await signWith(fileOf(name, chain));
  });

  it("signs, and OpenSSL finds the way to the root in the signature alone", () => {
    verify(pdf, chain.at(-1) ?? name);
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

const OID = {
  data: "1.2.840.113549.1.7.1",
  certBag: "1.2.840.113549.1.12.10.1.3",
  x509: "1.2.840.113549.1.9.22.1",
};

const readDer = (file: string): Asn1 =>
  forge.asn1.fromDer(toBinary(new Uint8Array(readFileSync(join(dir, file)))));

/** SafeContents (RFC 7292, 4.2) mit einem Zertifikatsbeutel ohne Attribute, unverschlüsselt. */
const safeWith = (inside: Asn1): Asn1 => {
  const bag = sequence(
    objectId(OID.certBag),
    explicit(sequence(objectId(OID.x509), explicit(octets(toDer(inside))))),
  );
  return sequence(objectId(OID.data), explicit(octets(toDer(sequence(bag)))));
};

/** Eine PKCS#12-Datei von OpenSSL, deren Inhalt `change` umbaut; ohne MAC, der sonst nicht mehr stimmte. */
const changedFile = (args: string[], change: (safes: Asn1[]) => Asn1[]): Uint8Array => {
  openssl(
    dir,
    ...["pkcs12", "-export", ...args, "-nomac", "-passout", "pass:geheim", "-out", "umgebaut.p12"],
  );
  const file = readDer("umgebaut.p12");
  const safes = forge.asn1.fromDer(content(child(child(child(file, 1), 1), 0)));
  const contents = octets(toDer(sequence(...change(children(safes)))));
  return fromBinary(toDer(sequence(child(file, 0), sequence(objectId(OID.data), explicit(contents)))));
};

const DORIS = ["-in", "Doris.pem", "-inkey", "Doris.key", "-certfile", "RSA-Wurzel.pem"];

describe("several certificates for the same key", () => {
  it("signs with the one the file ties to the key, wherever the others stand (RFC 2985, 5.5.2)", async () => {
    // So schreibt keytool einen Schlüsselspeicher, in dem auch das frühere Zertifikat steht.
    issue("Doris-frueher", ["-key", "Doris.key"], PERSON, "EC-Wurzel");
    openssl(dir, "x509", "-in", "Doris-frueher.pem", "-outform", "DER", "-out", "frueher.der");
    const pdf = await signWith(changedFile(DORIS, (safes) => [safeWith(readDer("frueher.der")), ...safes]));
    expect(checkSignatures(pdf)).toMatchObject([{ signer: "Doris", issuer: "RSA-Wurzel", intact: true }]);
    verify(pdf, "RSA-Wurzel");
  });
});

describe("a certificate bag that holds no certificate", () => {
  const derOf = (...args: string[]) => {
    openssl(dir, ...args, "-outform", "DER", "-out", "other.der");
    return readDer("other.der");
  };

  it.each<[string, () => Asn1]>([
    ["nothing", asn1Null],
    ["an empty sequence", () => sequence()],
    ["a request", () => derOf("req", "-new", "-key", "Anna.key", "-subj", "/CN=Anna")],
    ["a private key", () => derOf("pkcs8", "-topk8", "-nocrypt", "-in", "Anna.key")],
  ])("is left out of the signature: %s", async (_name, inside) => {
    const pdf = await signWith(changedFile(DORIS, (safes) => [...safes, safeWith(inside())]));
    verify(pdf, "RSA-Wurzel");
    expect(checkSignatures(pdf)).toMatchObject([{ signer: "Doris", intact: true }]);
  });
});
