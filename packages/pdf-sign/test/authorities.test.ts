import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, signPdf } from "../src";
import {
  type Asn1,
  asn1Null,
  bits,
  child,
  children,
  content,
  explicit,
  integer,
  objectId,
  octets,
  sequence,
  setOf,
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
const fileOf = (name: string, chain: string[], password = "geheim"): Uint8Array => {
  writeFileSync(join(dir, "chain.pem"), chain.map((one) => readFileSync(join(dir, `${one}.pem`))).join("\n"));
  openssl(
    dir,
    ...["pkcs12", "-export", "-in", `${name}.pem`, "-inkey", `${name}.key`, "-passout", `pass:${password}`],
    ...[...(chain.length > 0 ? ["-certfile", "chain.pem"] : []), "-out", `${name}.p12`],
  );
  return new Uint8Array(readFileSync(join(dir, `${name}.p12`)));
};

const signWith = async (p12: Uint8Array, password = "geheim"): Promise<Uint8Array> => {
  const identity = await readIdentity(p12, password);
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

/** Die Zertifikate in der Signatur, wie OpenSSL sie liest. */
const certificatesOf = (pdf: Uint8Array) => {
  writeFileSync(join(dir, "sig.der"), signatureParts(pdf).cms);
  return blocks(openssl(dir, "pkcs7", "-inform", "DER", "-in", "sig.der", "-print_certs"));
};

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

  it("signs, and OpenSSL finds the way to the root in the signature alone", async () => {
    verify(pdf, chain.at(-1) ?? name);
    expect(await checkSignatures(pdf)).toMatchObject([{ signer: name, issuer: chain[0], intact: true }]);
  });

  it("puts all certificates of the file into the signature, unchanged", () => {
    const issued = [name, ...chain].flatMap((one) => blocks(readFileSync(join(dir, `${one}.pem`), "utf8")));
    expect(certificatesOf(pdf).sort()).toEqual(issued.sort());
  });

  // In der CI Pflicht (der Job unit installiert poppler-utils).
  it.skipIf(!hasPoppler("pdfsig") && !process.env.CI)("satisfies Poppler's pdfsig", () => {
    const shown = execFileSync("pdfsig", [tempFile(pdf, "signiert.pdf")], { encoding: "utf8" });
    expect(shown).toContain("Signature Validation: Signature is Valid.");
  });
});

it("signs with a certificate from an EC authority whose file has a password beyond ASCII", async () => {
  const chain = ["EC-Zwischenstelle", "EC-Wurzel"];
  const pdf = await signWith(fileOf("Clara", chain, "Schlüssel€"), "Schlüssel€");
  verify(pdf, "EC-Wurzel");
  expect(certificatesOf(pdf)).toHaveLength(3);
  expect(await checkSignatures(pdf)).toMatchObject([{ signer: "Clara", issuer: chain[0], intact: true }]);
});

it("a file with an EC key is still refused", async () => {
  expect(await readIdentity(fileOf("Emil", ["EC-Wurzel"]), "geheim")).toMatchObject({
    ok: false,
    code: "no_rsa_key",
  });
});

it.each([
  ["none", []],
  ["one for another RSA key", ["-certfile", "RSA-Zwischenstelle.pem"]],
])("a file whose certificates do not belong to the key is still refused: %s", async (_name, others) => {
  // `-nocerts` lässt auch das eigene Zertifikat weg.
  openssl(
    dir,
    ...["pkcs12", "-export", "-nocerts", "-inkey", "Anna.key", ...others],
    ...["-passout", "pass:geheim", "-out", "ohne.p12"],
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
  localKeyId: "1.2.840.113549.1.9.21",
};

const readDer = (file: string): Asn1 =>
  forge.asn1.fromDer(toBinary(new Uint8Array(readFileSync(join(dir, file)))));

const certificateIn = (name: string): Asn1 => {
  openssl(dir, "x509", "-in", `${name}.pem`, "-outform", "DER", "-out", `${name}.der`);
  return readDer(`${name}.der`);
};

/** SafeContents (RFC 7292, 4.2) mit einem Zertifikatsbeutel, unverschlüsselt, auf Wunsch mit localKeyId. */
const safeWith = (inside: Asn1, keyId?: string): Asn1 => {
  const bag = sequence(
    objectId(OID.certBag),
    explicit(sequence(objectId(OID.x509), explicit(octets(toDer(inside))))),
    ...(keyId ? [setOf([sequence(objectId(OID.localKeyId), setOf([octets(keyId)]))])] : []),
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
  beforeAll(() => issue("Doris-frueher", ["-key", "Doris.key"], PERSON, "EC-Wurzel"));

  it("signs with the one the file ties to the key, wherever the others stand (RFC 2985, 5.5.2)", async () => {
    // So schreibt keytool einen Schlüsselspeicher, in dem auch das frühere Zertifikat steht.
    const earlier = safeWith(certificateIn("Doris-frueher"));
    const pdf = await signWith(changedFile(DORIS, (safes) => [earlier, ...safes]));
    expect(await checkSignatures(pdf)).toMatchObject([
      { signer: "Doris", issuer: "RSA-Wurzel", intact: true },
    ]);
    verify(pdf, "RSA-Wurzel");
  });

  // Mit `-nocerts` schreibt OpenSSL den Schlüssel ohne localKeyId, sonst mit der seines Zertifikats.
  it.each<[string, string[], string | undefined]>([
    ["neither has a localKeyId", ["-nocerts", "-inkey", "Doris.key"], undefined],
    ["only a certificate has one", ["-nocerts", "-inkey", "Doris.key"], "1"],
    ["the key's names no certificate", DORIS, undefined],
  ])("signs with the first one if the file ties none to the key: %s", async (_name, args, keyId) => {
    const own = [safeWith(certificateIn("Doris"), keyId), safeWith(certificateIn("Doris-frueher"))];
    const pdf = await signWith(changedFile(args, (safes) => [...own, ...safes.slice(-1)]));
    expect(await checkSignatures(pdf)).toMatchObject([
      { signer: "Doris", issuer: "RSA-Wurzel", intact: true },
    ]);
  });
});

const pemOf = (certificate: Asn1): string => {
  writeFileSync(join(dir, "one.der"), fromBinary(toDer(certificate)));
  return openssl(dir, "x509", "-inform", "DER", "-in", "one.der");
};

/** Dasselbe Zertifikat als X.509 v1: ohne version und ohne Erweiterungen (RFC 5280, 4.1), neu signiert. */
const asVersion1 = (name: string, by: string): Asn1 => {
  const [, ...fields] = children(child(certificateIn(name), 0));
  const signed = sequence(...fields.slice(0, 6));
  writeFileSync(join(dir, "tbs.der"), fromBinary(toDer(signed)));
  openssl(dir, "dgst", "-sha256", "-sign", `${by}.key`, "-out", "tbs.sig", "tbs.der");
  const signature = toBinary(new Uint8Array(readFileSync(join(dir, "tbs.sig"))));
  return sequence(signed, child(signed, 1), bits(signature));
};

it("puts X.509 v1 certificates into the signature unchanged, one's own and the root", async () => {
  const issued = [asVersion1("Anna", "EC-Wurzel"), asVersion1("EC-Wurzel", "EC-Wurzel")];
  const pdf = await signWith(
    changedFile(["-nocerts", "-inkey", "Anna.key"], (safes) => [
      ...issued.map((one) => safeWith(one)),
      ...safes,
    ]),
  );
  verify(pdf, "EC-Wurzel");
  expect(certificatesOf(pdf).sort()).toEqual(issued.flatMap((one) => blocks(pemOf(one))).sort());
});

it("puts unusual but valid certificates into the signature unchanged", async () => {
  // Dieselbe Option noch einmal: Bei OpenSSL gilt die letzte.
  issue("Bis-2126", EC, AUTHORITY, undefined, ["-days", "36500"]); // ab 2050 GeneralizedTime (4.1.2.5)
  issue("Mehrwertig", EC, AUTHORITY, undefined, ["-subj", "/CN=Mehrwertig+O=Stelle/C=DE"]); // 4.1.2.4
  issue("Namenlos", RSA, PERSON, "EC-Wurzel", ["-subj", "/"]); // 4.1.2.6
  const unusual = ["Bis-2126", "Mehrwertig", "Namenlos"];
  const issued = ["Anna", ...unusual].map((one) => pemOf(certificateIn(one)).trim());
  expect(certificatesOf(await signWith(fileOf("Anna", unusual))).sort()).toEqual(issued.sort());
});

describe("a certificate bag that holds no certificate", () => {
  const { asn1 } = forge;
  const derOf = (...args: string[]) => {
    openssl(dir, ...args, "-outform", "DER", "-out", "other.der");
    return readDer("other.der");
  };

  /** Das Zertifikat der EC-Wurzel, in dessen signiertem Teil (RFC 5280, 4.1) ein Feld ersetzt ist. */
  const parts = () => children(derOf("x509", "-in", "EC-Wurzel.pem"));
  const withField = (index: number, value: Asn1): Asn1 => {
    const [signed, ...rest] = parts();
    return sequence(sequence(...children(signed).map((one, at) => (at === index ? value : one))), ...rest);
  };
  const extensions = (value: Asn1) => asn1.create(asn1.Class.CONTEXT_SPECIFIC, 3, true, [value]);

  it.each<[string, () => Asn1]>([
    ["nothing", asn1Null],
    ["an empty sequence", () => sequence()],
    ["a request", () => derOf("req", "-new", "-key", "Anna.key", "-subj", "/CN=Anna")],
    ["a private key", () => derOf("pkcs8", "-topk8", "-nocrypt", "-in", "Anna.key")],
    ["a damaged certificate, a SET", () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, parts())],
    ["a damaged certificate, [APPLICATION 16]", () => asn1.create(asn1.Class.APPLICATION, 16, true, parts())],
    ["a damaged certificate, its version NULL", () => withField(0, explicit(asn1Null()))],
    ["a damaged certificate without a number", () => withField(1, integer(""))],
    ["a damaged certificate without an algorithm", () => withField(2, sequence())],
    ["a damaged certificate with NULL as issuer", () => withField(3, sequence(asn1Null()))],
    ["a damaged certificate without validity", () => withField(4, sequence())],
    ["a damaged certificate without a key", () => withField(6, sequence())],
    ["a damaged certificate, its extensions NULL", () => withField(7, extensions(asn1Null()))],
    ["a damaged certificate, an extension NULL", () => withField(7, extensions(sequence(asn1Null())))],
  ])("is left out of the signature: %s", async (_name, inside) => {
    const pdf = await signWith(changedFile(DORIS, (safes) => [...safes, safeWith(inside())]));
    verify(pdf, "RSA-Wurzel");
    expect(await checkSignatures(pdf)).toMatchObject([{ signer: "Doris", intact: true }]);
  });
});

describe("a second certificate with issuer and number of the signer's", () => {
  // Die Signatur nennt ihr Zertifikat mit Aussteller und Nummer (RFC 5652, 5.3); kleine eigene Stellen
  // geben jedem die 1, auch sich selbst. Ein kürzeres steht im SET OF vorn.
  const first = ["-set_serial", "1"];
  const SAME = ["-key", "Friederike.key"];

  it.each<[string, string[], string[], string[] | null]>([
    ["the EC root itself", EC, first, null],
    ["the RSA root itself", RSA, first, null],
    ["another person's, with an EC key", EC, [], EC],
    ["another person's, with an RSA key", RSA, [], RSA],
    ["one for the same key with another name", RSA, [], SAME],
  ])("does not take the signer's place: %s", async (_name, root, rootNumber, other) => {
    issue("Stelle", root, AUTHORITY, undefined, rootNumber);
    issue("Friederike", RSA, PERSON, "Stelle", first);
    if (other) issue("Udo", other, PERSON, "Stelle", first);
    const pdf = await signWith(fileOf("Friederike", [...(other ? ["Udo"] : []), "Stelle"]));
    verify(pdf, "Stelle");
    expect(await checkSignatures(pdf)).toMatchObject([{ signer: "Friederike", intact: true }]);
  });
});

it("keeps the authorities if each numbers its certificates from 1", async () => {
  const first = ["-set_serial", "1"];
  issue("Oben", EC, AUTHORITY, undefined, first);
  issue("Mitte", EC, AUTHORITY, "Oben", first);
  issue("Unten", RSA, PERSON, "Mitte", first);
  const pdf = await signWith(fileOf("Unten", ["Mitte", "Oben"]));
  verify(pdf, "Oben");
  expect(certificatesOf(pdf)).toHaveLength(3);
});
