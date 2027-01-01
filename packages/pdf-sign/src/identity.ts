import forge from "node-forge";
import { type Asn1, bits, child, children, isTagged, sequence, toDer } from "./asn1";
import { fromBinary, toBinary } from "./bytes";
import { asResult, refuse, type Signed } from "./refusal";

const { asn1 } = forge;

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

/**
 * Der Name, auf den ein Zertifikat lautet: Person oder Stelle (CN), sonst die Organisation (O). node-forge gibt
 * UTF8String, die Kodierung für Namen mit Umlauten (RFC 5280, 4.1.2.4), Byte für Byte heraus: aus „Jörg“ würde
 * „JÃ¶rg“. Was kein UTF-8 ist, wird zu „�“ und wirft nicht: Daran scheiterte sonst die Prüfung der ganzen Datei.
 */
export const nameOf = (attributes: forge.pki.Certificate["subject"]): string => {
  const field = attributes.getField("CN") ?? attributes.getField("O");
  if (!field) return "Unbekannt";
  const value = String(field.value);
  return field.valueTagClass === asn1.Type.UTF8 ? new TextDecoder().decode(fromBinary(value)) : value;
};

const sameKey = (key: forge.pki.rsa.PrivateKey, certificate: forge.pki.Certificate) => {
  const publicKey = certificate.publicKey as forge.pki.rsa.PublicKey;
  return publicKey.n?.equals(key.n) ?? false;
};

/** Woran node-forge ein falsches Passwort meldet; „MAC iteration count“ (über 1 000 000) ist keins. */
const WRONG_PASSWORD = /^(?!.*iteration count).*(mac|password|decrypt)/i;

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

const NEVER_EMPTY = [asn1.Type.INTEGER, asn1.Type.BITSTRING, asn1.Type.OID, asn1.Type.SET];

/**
 * Der Typ eines Elements (X.690 8.1.2), ein Kontext-Tag in Klammern; „?“ bei einer anderen Klasse, einer
 * Bauart, die nicht zum Typ passt (zusammengesetzt sind nur SEQUENCE und SET), und einem leeren Wert, wo
 * keiner erlaubt ist.
 */
const labelOf = ({ tagClass, type, constructed, value }: Asn1): string => {
  if (tagClass === asn1.Class.CONTEXT_SPECIFIC) return `[${type}]`;
  const composed = type === asn1.Type.SEQUENCE || type === asn1.Type.SET;
  const empty = value.length === 0 && NEVER_EMPTY.includes(type);
  return tagClass === asn1.Class.UNIVERSAL && constructed === composed && !empty ? String(type) : "?";
};

/** Ob ein Knoten genau diese Elemente enthält. */
const holds = (node: Asn1 | undefined, shape: RegExp): boolean =>
  Array.isArray(node?.value) && shape.test(node.value.map(labelOf).join(" "));

/** AlgorithmIdentifier (4.1.1.2): die OID und höchstens ein Parameter. */
const ALGORITHM = /^6( \d+)?$/;

/** Name (4.1.2.4): SETs aus Paaren von OID und Wert; der Name einer Person darf leer sein. */
const isName = (node: Asn1 | undefined): boolean =>
  holds(node, /^(17( 17)*)?$/) &&
  children(node).every(
    (part) => holds(part, /^16( 16)*$/) && children(part).every((one) => holds(one, /^6 \d+$/)),
  );

/** Extensions (4.1): je eine OID, vielleicht critical, der Inhalt als OCTET STRING. */
const isExtensions = (node: Asn1): boolean =>
  holds(node, /^16$/) &&
  holds(child(node, 0), /^16( 16)*$/) &&
  children(child(node, 0)).every((one) => holds(one, /^6( 1)? 4$/));

/** Der signierte Teil (RFC 5280, 4.1): auf die Nummer folgen fünf SEQUENCE, danach nur Kontext-Tags. */
const isSignedPart = (node: Asn1): boolean => {
  if (!holds(node, /^(\[0\] )?2( 16){5}( \[1\])?( \[2\])?( \[3\])?$/)) return false;
  const [, algorithm, issuer, validity, subject, key] = children(node).filter(
    (field) => !isTagged(field, field.type),
  );
  return (
    holds(algorithm, ALGORITHM) &&
    isName(issuer) &&
    holds(validity, /^2[34] 2[34]$/) && // UTCTime oder GeneralizedTime
    isName(subject) &&
    holds(key, /^16 3$/) &&
    holds(children(key).at(0), ALGORITHM) &&
    children(node).every((field) => !isTagged(field, 0) || holds(field, /^2$/)) &&
    children(node).every((field) => !isTagged(field, 3) || isExtensions(field))
  );
};

/**
 * Ob das ein Zertifikat ist (RFC 5280, 4.1): signierter Teil, Verfahren, Signatur. Etwas anderes unter den
 * Zertifikaten macht die ganze Signatur unlesbar, und node-forge prüft nur, was es ganz liest.
 */
const isCertificate = (node: Asn1): boolean =>
  labelOf(node) === "16" &&
  holds(node, /^16 16 3$/) &&
  isSignedPart(child(node, 0)) &&
  holds(child(node, 1), ALGORITHM);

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
  const keyId = localKeyId(keyBag);
  const own = matching.find((one) => keyId !== undefined && one.keyId === keyId) ?? matching[0];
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
    name: nameOf(certificate.subject),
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
