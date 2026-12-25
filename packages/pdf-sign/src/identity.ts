import forge from "node-forge";
import { type Asn1, children, sequence } from "./asn1";
import { fromBinary, toBinary } from "./bytes";
import { asResult, refuse, type Signed } from "./refusal";

/** Wer signiert: ein Zertifikat mit seinem Schlüssel aus einer PKCS#12-Datei (RFC 7292), gelesen oder neu gemacht. */

/** The kinds of bags a PKCS#12 file holds (RFC 7292, 4.2); node-forge's table types them as optional. */
const BAG = {
  key: "1.2.840.113549.1.12.10.1.1",
  shroudedKey: "1.2.840.113549.1.12.10.1.2",
  certificate: "1.2.840.113549.1.12.10.1.3",
} as const;

/** A certificate and its key from a PKCS#12 file (.p12, .pfx). */
export type SigningIdentity = {
  key: forge.pki.rsa.PrivateKey;
  certificate: forge.pki.Certificate;
  /** The other certificates of the file: the chain up to the issuer, sent along with the signature. */
  chain: forge.pki.Certificate[];
  /** The certificate's common name, else its organisation. */
  name: string;
};

const commonName = (certificate: forge.pki.Certificate): string =>
  String(
    certificate.subject.getField("CN")?.value ?? certificate.subject.getField("O")?.value ?? "Unbekannt",
  );

const sameKey = (key: forge.pki.rsa.PrivateKey, certificate: forge.pki.Certificate) => {
  const publicKey = certificate.publicKey as forge.pki.rsa.PublicKey;
  return publicKey.n?.equals(key.n) ?? false;
};

/** Woran node-forge ein falsches Passwort meldet. */
const WRONG_PASSWORD = /mac|password|decrypt/i;

/**
 * So beanstandet node-forge ASN.1, das es lesen, aber nicht verwenden kann. Ein falsches Passwort trifft manchmal
 * zufällig eine gültige Auffüllung; was dann herauskommt, ist meist kein ASN.1 und scheitert mit anderen Meldungen.
 */
const READABLE = /^(Unsupported|Cannot read) /;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Das PFX ohne seine Prüfsumme (RFC 7292, 4: version, authSafe, macData OPTIONAL). */
const withoutMac = (pfx: Asn1): Asn1 => sequence(...children(pfx).slice(0, 2));

/**
 * node-forge nimmt ein Passwort für alles, und bei PBES2 seine Zeichen, wie sie sind. Andere Programme,
 * darunter OpenSSL, nehmen dort UTF-8 (RFC 8018, 3) und nur für die Prüfsumme BMPString (RFC 7292, B.1).
 * Scheitert also nicht die Prüfsumme, sondern erst das Entschlüsseln, wird es noch einmal mit UTF-8 versucht;
 * die Prüfsumme bleibt dann weg. Sie fängt Tippfehler im Passwort ab und das hat sie schon getan; vor
 * Fälschung schützt sie nicht, denn eine Datei ohne sie gilt auch. Der zweite Fehler gilt nur,
 * wenn UTF-8 beim Entschlüsseln geholfen hat, sonst der erste.
 */
const decrypt = (pfx: Asn1, password: string): forge.pkcs12.Pkcs12Pfx => {
  try {
    return forge.pkcs12.pkcs12FromAsn1(pfx, password);
  } catch (first) {
    if (messageOf(first).includes("MAC")) throw first;
    try {
      return forge.pkcs12.pkcs12FromAsn1(withoutMac(pfx), toBinary(new TextEncoder().encode(password)));
    } catch (second) {
      throw READABLE.test(messageOf(second)) ? second : first;
    }
  }
};

const openStore = (p12: Uint8Array, password: string): forge.pkcs12.Pkcs12Pfx => {
  try {
    return decrypt(forge.asn1.fromDer(toBinary(p12)), password);
  } catch (error) {
    const message = messageOf(error);
    if (WRONG_PASSWORD.test(message)) {
      refuse("Das Passwort passt nicht zur Zertifikatsdatei.", "wrong_password");
    }
    refuse(`Die Zertifikatsdatei lässt sich nicht lesen: ${message}`, "certificate_unreadable", message);
  }
};

/**
 * Opens a PKCS#12 file with its password. RSA keys only: node-forge signs with RSA, as most
 * certificates for signing documents are.
 */
const identityOf = (p12: Uint8Array, password: string): SigningIdentity => {
  const store = openStore(p12, password);
  const bags = (type: string): forge.pkcs12.Bag[] => store.getBags({ bagType: type })[type] ?? [];
  const keys = [...bags(BAG.shroudedKey), ...bags(BAG.key)]
    .map((bag) => bag.key as forge.pki.rsa.PrivateKey | undefined)
    .filter((key): key is forge.pki.rsa.PrivateKey => Boolean(key?.n));
  const certificates = bags(BAG.certificate)
    .map((bag) => bag.cert)
    .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
  const key = keys[0];
  if (!key) refuse("Die Zertifikatsdatei enthält keinen RSA-Schlüssel.", "no_rsa_key");
  const certificate = certificates.find((cert: forge.pki.Certificate) => sameKey(key, cert));
  if (!certificate) refuse("Die Zertifikatsdatei enthält kein Zertifikat zum Schlüssel.", "no_certificate");
  return {
    key,
    certificate,
    chain: certificates.filter((cert: forge.pki.Certificate) => cert !== certificate),
    name: commonName(certificate),
  };
};

export const readIdentity = (p12: Uint8Array, password: string): Promise<Signed<SigningIdentity>> =>
  asResult(() => identityOf(p12, password));

/** 3072 Bit: BSI TR-02102-1 empfiehlt für RSA mindestens 3000. */
const KEY_BITS = 3072;

/** „no well-defined expiration date“ (RFC 5280, 4.1.2.5). */
const NEVER = new Date("9999-12-31T23:59:59Z");

/**
 * Ein neues, selbst signiertes Zertifikat mit seinem Schlüssel, nur zum Signieren, als PKCS#12-Datei.
 * Es läuft nicht ab: Niemand bürgt dafür, also gibt es auch niemanden, der es erneuert.
 */
export const makeSelfSigned = (name: string, password: string, now: Date): Uint8Array => {
  const keys = forge.pki.rsa.generateKeyPair({ bits: KEY_BITS, e: 0x10001 });
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = keys.publicKey;
  // Zufällig, positiv und höchstens 20 Bytes lang (RFC 5280, 4.1.2.2): das erste Byte 01 bis 7f.
  certificate.serialNumber = `4${forge.util.bytesToHex(forge.random.getBytesSync(16)).slice(1)}`;
  certificate.validity.notBefore = now;
  certificate.validity.notAfter = NEVER;
  const subject = [{ name: "commonName", value: name }];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  certificate.setExtensions([
    { name: "basicConstraints", critical: true, cA: false },
    { name: "keyUsage", critical: true, digitalSignature: true, nonRepudiation: true },
    { name: "subjectKeyIdentifier" },
  ]);
  certificate.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [certificate], password, { algorithm: "aes256" });
  return fromBinary(forge.asn1.toDer(p12).getBytes());
};
