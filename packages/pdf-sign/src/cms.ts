import forge from "node-forge";
import {
  type Asn1,
  asn1Null,
  child,
  children,
  content,
  explicit,
  integer,
  isTagged,
  objectId,
  octets,
  readObjectId,
  sequence,
  setOf,
  taggedSetOf,
  toDer,
} from "./asn1";
import { fromBinary, toBinary } from "./bytes";
import { certificateAsn1, issuerAndSerial, type SigningIdentity } from "./identity";
import { refuse } from "./refusal";

/**
 * Die Signatur selbst: CMS SignedData (RFC 5652, 5) mit den Attributen von CAdES (ETSI EN 319 122-1),
 * wie PAdES sie für die Stufen B-B und, mit Zeitstempel, B-T verlangt (ETSI EN 319 142-1 V1.2.1, 6.3,
 * Tabelle 1). node-forge schreibt SignedData auch, aber ohne signing-certificate-v2 und ohne die
 * Reihenfolge von DER; es liefert hier ASN.1, SHA-256 und RSA.
 */

const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  /** RFC 5035, 3: das Zertifikat, mit dem signiert ist, als Hash. */
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  /** ETSI EN 319 122-1, 5.3; RFC 3161, Anhang A. */
  signatureTimeStampToken: "1.2.840.113549.1.9.16.2.14",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsaEncryption: "1.2.840.113549.1.1.1",
} as const;

/** Holt zum Wert der Signatur das TimeStampToken (RFC 3161, 2.4.2) als DER; null, wenn es keins gibt. */
export type Timestamp = (signature: Uint8Array) => Promise<Uint8Array | null>;

const sha256 = (binary: string): forge.md.MessageDigest => forge.md.sha256.create().update(binary);

/** Die Hashverfahren, mit denen eine Signatur geprüft wird, unter ihrem Namen in WebCrypto. */
const DIGESTS = {
  "SHA-1": forge.md.sha1,
  "SHA-256": forge.md.sha256,
  "SHA-384": forge.md.sha384,
  "SHA-512": forge.md.sha512,
};
export type DigestName = keyof typeof DIGESTS;

/** Ein Hash in node-forge, für kurze Daten. */
export const forgeDigest = (name: DigestName, binary: string): forge.md.MessageDigest =>
  DIGESTS[name].create().update(binary);

/**
 * Der Hash über das ganze PDF: mit WebCrypto, wo es das gibt, denn node-forge rechnet in JavaScript und
 * hielte den Server bei 50 MB sekundenlang an. Im Browser fehlt es ohne HTTPS (secure context).
 */
export const digestOf = async (data: Uint8Array, name: DigestName = "SHA-256"): Promise<string> =>
  globalThis.crypto?.subtle
    ? toBinary(new Uint8Array(await crypto.subtle.digest(name, data as Uint8Array<ArrayBuffer>)))
    : forgeDigest(name, toBinary(data)).digest().getBytes();

/** Der SHA-256 eines PDFs in Hex: Damit nennt ein Speichern die Fassung, auf der es aufbaut (files-api ifMatchHeader). */
export const sha256Hex = async (pdf: Uint8Array): Promise<string> =>
  forge.util.bytesToHex(await digestOf(pdf));

const attribute = (type: string, value: Asn1): Asn1 => sequence(objectId(type), setOf([value]));

/** SHA-256 ohne Parameter (RFC 5754, 2: „MUST generate … with absent parameters“). */
export const sha256Algorithm = (): Asn1 => sequence(objectId(OID.sha256));

/**
 * SigningCertificateV2 mit einem ESSCertIDv2 (RFC 5035, 3 und 4): SHA-256 ist der DEFAULT von
 * hashAlgorithm und steht in DER deshalb nicht da; issuerSerial wäre nur ein Hinweis (ETSI EN
 * 319 122-1, 5.2.2.3, NOTE 2).
 */
const signingCertificate = (certificate: Asn1): Asn1 =>
  sequence(sequence(sequence(octets(sha256(toDer(certificate)).digest().getBytes()))));

/** `detail`: warum, wenn der Dienst ein Token gab, das sich nicht verwenden lässt. */
export const refuseTimestamp = (detail?: string): never =>
  refuse(
    "Der Zeitstempeldienst antwortet gerade nicht wie erwartet. Bitte versuche es später noch einmal.",
    "no_timestamp",
    detail,
  );

const timestampAttributes = async (signature: string, timestamp: Timestamp | undefined): Promise<Asn1[]> => {
  if (!timestamp) return [];
  const token = await timestamp(fromBinary(signature));
  if (!token) return refuseTimestamp();
  const parsed = forge.asn1.fromDer(toBinary(token));
  // [1] unsignedAttrs (RFC 5652, 5.3): Der Zeitstempel gilt dem Wert der Signatur, er kommt nach ihr.
  return [taggedSetOf(1, [attribute(OID.signatureTimeStampToken, parsed)])];
};

/** Eine losgelöste Signatur über die Daten, SHA-256 mit RSA, auf Wunsch mit Zeitstempel; DER. */
export const signCms = async (
  data: Uint8Array,
  identity: SigningIdentity,
  timestamp?: Timestamp,
): Promise<Uint8Array> => {
  const certificate = certificateAsn1(identity.certificate);
  // Kein signing-time: PAdES verbietet es, die Zeit steht in /M (Tabelle 1).
  const attributes = [
    attribute(OID.contentType, objectId(OID.data)),
    attribute(OID.messageDigest, octets(await digestOf(data))),
    attribute(OID.signingCertificateV2, signingCertificate(certificate)),
  ];
  // Signiert wird das SET OF, nicht das Tag [0], das im SignerInfo steht (RFC 5652, 5.4).
  const signature = identity.key.sign(sha256(toDer(setOf(attributes))));
  const signerInfo = sequence(
    integer("\x01"), // version 1 bei issuerAndSerialNumber (5.3)
    issuerAndSerial(certificate),
    sha256Algorithm(),
    taggedSetOf(0, attributes),
    sequence(objectId(OID.rsaEncryption), asn1Null()),
    octets(signature),
    ...(await timestampAttributes(signature, timestamp)),
  );
  const signedData = sequence(
    integer("\x01"), // version 1: nur X.509-Zertifikate, Inhalt id-data, SignerInfo 1 (5.1)
    setOf([sha256Algorithm()]),
    sequence(objectId(OID.data)), // losgelöst: ohne eContent (5.2)
    taggedSetOf(0, [certificate, ...identity.chain]),
    setOf([signerInfo]),
  );
  return fromBinary(toDer(sequence(objectId(OID.signedData), explicit(signedData))));
};

export type SignerInfo = {
  /** Das Zertifikat, das der SignerInfo nennt, sonst das erste; undefined, wenn keins dabei ist. */
  certificate: Asn1 | undefined;
  digest: string;
  /** Die signierten Attribute, je Typ sein Wert; null, wenn es keine gibt. */
  attributes: Map<string, Asn1> | null;
  /** Worüber die Signatur geht: die Attribute als SET OF, DER (RFC 5652, 5.4). */
  signedAttributes: string;
  signature: string;
};

export type SignedData = {
  /** Der Inhalt, wenn er dabei ist (eContent), und sein Typ. */
  contentType: string;
  content: string | null;
  signer: SignerInfo;
};

const signerInfoOf = (node: Asn1, certificates: Asn1[]): SignerInfo => {
  const [, id, digest, ...rest] = children(node);
  const signedAttributes = rest.find((field) => isTagged(field, 0));
  // signatureAlgorithm, signature, [1] unsignedAttrs
  const signature = rest.filter((field) => field !== signedAttributes).at(1);
  if (!id || !digest || !signature) throw new Error("Unexpected ASN.1 structure.");
  // Das SignerInfo sagt, welches Zertifikat es ist; die Reihenfolge der Zertifikate sagt nichts.
  const named = certificates.find((certificate) => toDer(issuerAndSerial(certificate)) === toDer(id));
  return {
    certificate: named ?? certificates[0],
    digest: readObjectId(child(digest, 0)),
    attributes:
      signedAttributes === undefined
        ? null
        : new Map(
            children(signedAttributes).map((entry) => [
              readObjectId(child(entry, 0)),
              child(child(entry, 1), 0),
            ]),
          ),
    signedAttributes:
      signedAttributes === undefined
        ? ""
        : toDer(
            forge.asn1.create(
              forge.asn1.Class.UNIVERSAL,
              forge.asn1.Type.SET,
              true,
              children(signedAttributes),
            ),
          ),
    signature: content(signature),
  };
};

/** Liest eine ContentInfo mit SignedData (RFC 5652, 3 und 5.1) und ihren ersten Unterzeichner; wirft, wenn es keine ist. */
export const readSignedData = (contentInfo: Asn1): SignedData => {
  if (readObjectId(child(contentInfo, 0)) !== OID.signedData) throw new Error("Not SignedData.");
  const signedData = child(child(contentInfo, 1), 0);
  const encapsulated = child(signedData, 2);
  const inside = children(encapsulated).at(1);
  const certificates = children(signedData).find((field) => isTagged(field, 0));
  return {
    contentType: readObjectId(child(encapsulated, 0)),
    content: inside === undefined ? null : content(child(inside, 0)),
    signer: signerInfoOf(
      child(child(signedData, -1), 0),
      // Neben X.509 kann das SET auch andere Arten tragen, mit Kontext-Tag (10.2.2).
      certificates === undefined
        ? []
        : children(certificates).filter((entry) => entry.tagClass === forge.asn1.Class.UNIVERSAL),
    ),
  };
};

/**
 * Ob das signierte Attribut signing-certificate-v2 ein anderes Zertifikat nennt als das vorgelegte:
 * Zum selben Schlüssel kann es ein zweites auf einen anderen Namen geben (RFC 5035, 2). Ohne das
 * Attribut, oder mit einem anderen Hash als SHA-256, ist nichts bekannt, also false.
 */
export const namesOtherCertificate = ({ attributes, certificate }: SignerInfo): boolean => {
  const value = attributes?.get(OID.signingCertificateV2);
  if (!value || !certificate) return false;
  const first = child(child(value, 0), 0);
  const [hash] = children(first);
  if (hash?.type !== forge.asn1.Type.OCTETSTRING) return false;
  return content(hash) !== sha256(toDer(certificate)).digest().getBytes();
};
