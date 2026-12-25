import forge from "node-forge";
import { type Asn1, bits, child, children, isTagged, sequence, toDer } from "./asn1";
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
  /** The other certificates of the file: the chain up to the issuer, sent along with the signature as they are. */
  chain: Asn1[];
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

/**
 * Das Zertifikat, wie es ausgestellt wurde (RFC 5280, 4.1). `certificateToAsn1` von node-forge schriebe das
 * Verfahren der Signatur neu, bei ECDSA mit einem NULL zu viel; es steht genauso im signierten Teil (4.1.1.2).
 */
export const certificateAsn1 = ({ tbsCertificate, signature }: forge.pki.Certificate): Asn1 => {
  // [0] version fehlt bei v1, dann serialNumber und signature.
  const algorithm = child(tbsCertificate, isTagged(child(tbsCertificate, 0), 0) ? 2 : 1);
  return sequence(tbsCertificate, algorithm, bits(signature));
};

/** TBSCertificate (RFC 5280, 4.1): [0] version, serialNumber, signature, issuer, …; version fehlt bei v1. */
export const issuerAndSerial = (certificate: Asn1): Asn1 => {
  const fields = children(child(certificate, 0));
  const serial = fields.findIndex((field) => !isTagged(field, 0));
  return sequence(fields[serial + 2] as Asn1, fields[serial] as Asn1);
};

/** Welche Elemente ein Knoten enthält: der Typ (X.690 8.1.2), ein Kontext-Tag in Klammern. */
const shapeOf = (node: Asn1): string =>
  Array.isArray(node.value)
    ? node.value.map((one) => (isTagged(one, one.type) ? `[${one.type}]` : one.type)).join(" ")
    : "";

/**
 * Ob das ein Zertifikat ist (RFC 5280, 4.1): signierter Teil, Verfahren, Signatur, und im signierten Teil auf
 * die Nummer fünf SEQUENCE. Etwas anderes unter den Zertifikaten macht die ganze Signatur unlesbar.
 */
const isCertificate = (node: Asn1): boolean =>
  shapeOf(node) === "16 16 3" && /^(\[0\] )?2( 16){5}( \[[1-3]\])*$/.test(shapeOf(child(node, 0)));

/**
 * Ein Zertifikat der Datei. node-forge verwirft, was eine Stelle mit EC-Schlüssel signiert hat, weil es dabei
 * den Hash dazu bilden will; ohne ihn liest es das Zertifikat. Null, wenn es das auch dann nicht kann, etwa
 * weil der Schlüssel darin kein RSA ist.
 */
const readCertificate = ({ cert, asn1 }: forge.pkcs12.Bag): forge.pki.Certificate | null => {
  if (cert) return cert;
  try {
    return forge.pki.certificateFromAsn1(asn1);
  } catch {
    return null;
  }
};

/** Womit die Datei einen Schlüssel und sein Zertifikat einander zuordnet, wenn sie es tut (RFC 2985, 5.5.2). */
const localKeyId = ({ attributes }: forge.pkcs12.Bag): string | undefined => attributes.localKeyId?.[0];

const openStore = (p12: Uint8Array, password: string): forge.pkcs12.Pkcs12Pfx => {
  try {
    return forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(toBinary(p12)), password);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/mac|password|decrypt/i.test(message)) {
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
  const keyBag = [...bags(BAG.shroudedKey), ...bags(BAG.key)].find((bag) => bag.key?.n);
  const certificates = bags(BAG.certificate).map((bag) => {
    const certificate = readCertificate(bag);
    return {
      certificate,
      asn1: certificate ? certificateAsn1(certificate) : bag.asn1,
      keyId: localKeyId(bag),
    };
  });
  const key = keyBag?.key;
  if (!key) refuse("Die Zertifikatsdatei enthält keinen RSA-Schlüssel.", "no_rsa_key");
  // Zum selben Schlüssel kann es mehrere geben, etwa ein früheres; ohne Zuordnung gilt das erste.
  const matching = certificates.filter((one) => one.certificate && sameKey(key, one.certificate));
  const own = matching.find((one) => one.keyId === localKeyId(keyBag)) ?? matching[0];
  const certificate = own?.certificate;
  if (!certificate) refuse("Die Zertifikatsdatei enthält kein Zertifikat zum Schlüssel.", "no_certificate");
  const ownId = toDer(issuerAndSerial(certificateAsn1(certificate)));
  // Die Signatur nennt ihr Zertifikat nur mit Aussteller und Nummer (RFC 5652, 5.3): Ein zweites mit
  // denselben nähmen Leser statt des eigenen, und sie gälte nirgends.
  const belongsToChain = (node: Asn1): boolean =>
    isCertificate(node) && toDer(issuerAndSerial(node)) !== ownId;
  return {
    key,
    certificate,
    chain: certificates.map((one) => one.asn1).filter(belongsToChain),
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
