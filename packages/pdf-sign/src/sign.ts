import forge from "node-forge";
import { type ByteRange, fromBinary, latin1, signedBytes, toBinary } from "./bytes";
import {
  addSignaturePlaceholder,
  BYTE_RANGE_PLACEHOLDER,
  SIGNATURE_BYTES,
  type SignatureInfo,
} from "./placeholder";
import { asResult, refuse, type Signed } from "./refusal";

export type { Signed } from "./refusal";

/** The object identifiers in use (RFC 2315, RFC 7292, NIST); node-forge's table types them as optional. */
export const OID = {
  data: "1.2.840.113549.1.7.1",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  sha256: "2.16.840.1.101.3.4.2.1",
  keyBag: "1.2.840.113549.1.12.10.1.1",
  shroudedKeyBag: "1.2.840.113549.1.12.10.1.2",
  certBag: "1.2.840.113549.1.12.10.1.3",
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

/**
 * Opens a PKCS#12 file with its password. RSA keys only: node-forge signs with RSA, as most
 * certificates for signing documents are.
 */
const identityOf = (p12: Uint8Array, password: string): SigningIdentity => {
  let store: forge.pkcs12.Pkcs12Pfx;
  try {
    store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(toBinary(p12)), password);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/mac|password|decrypt/i.test(message)) {
      refuse("Das Passwort passt nicht zur Zertifikatsdatei.", "wrong_password");
    }
    refuse(`Die Zertifikatsdatei lässt sich nicht lesen: ${message}`, "certificate_unreadable", message);
  }
  const bags = (type: string): forge.pkcs12.Bag[] => store.getBags({ bagType: type })[type] ?? [];
  const keys = [...bags(OID.shroudedKeyBag), ...bags(OID.keyBag)]
    .map((bag) => bag.key as forge.pki.rsa.PrivateKey | undefined)
    .filter((key): key is forge.pki.rsa.PrivateKey => Boolean(key?.n));
  const certificates = bags(OID.certBag)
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

/**
 * Where the placeholders are: the /ByteRange array and the /Contents hex string after it, in the
 * signature dictionary that starts at `signatureAt`. Not the last ones in the file: the update carries
 * over what the PDF's own trailer holds (7.5.6), so someone else's PDF could bring the same text there
 * and get the signature instead of the field.
 */
const findPlaceholder = (pdf: Uint8Array, signatureAt: number) => {
  const text = latin1(pdf);
  // pdf-lib writes arrays with spaces inside the brackets: "/ByteRange [ 0 /********** … ]".
  const star = `/\\${BYTE_RANGE_PLACEHOLDER.split("").join("\\")}`;
  const pattern = new RegExp(`/ByteRange\\s*\\[\\s*0\\s+${star}\\s+${star}\\s+${star}\\s*\\]`, "g");
  pattern.lastIndex = signatureAt;
  const found = pattern.exec(text);
  if (!found) refuse("Das PDF hat keinen Platz für eine Signatur.", "no_placeholder");
  const byteRange = found.index;
  const rangeEnd = byteRange + found[0].length;
  const contents = text.indexOf("/Contents <", byteRange);
  const start = text.indexOf("<", contents);
  const end = text.indexOf(">", start) + 1;
  if (contents < 0 || end - start - 2 !== SIGNATURE_BYTES * 2) {
    refuse("Der Platz für die Signatur ist beschädigt.", "placeholder_damaged");
  }
  return { byteRange, rangeEnd, start, end };
};

/** "/ByteRange [0 10 20 30]" padded with spaces to the placeholder's length. */
export const byteRangeText = (range: ByteRange, length: number): string => {
  const text = `/ByteRange [${range.join(" ")}]`;
  if (text.length > length)
    refuse("Das PDF ist zu groß für den Platz der Signatur.", "too_large_for_placeholder");
  return text.padEnd(length, " ");
};

/** A detached PKCS#7 signature (RFC 2315) over the data, SHA-256, with the signing time. */
export const pkcs7 = (data: Uint8Array, identity: SigningIdentity, date: Date): Uint8Array => {
  const message = forge.pkcs7.createSignedData();
  message.content = forge.util.createBuffer(toBinary(data));
  message.addCertificate(identity.certificate);
  for (const certificate of identity.chain) message.addCertificate(certificate);
  message.addSigner({
    key: identity.key,
    certificate: identity.certificate,
    digestAlgorithm: OID.sha256,
    authenticatedAttributes: [
      { type: OID.contentType, value: OID.data },
      { type: OID.messageDigest },
      // node-forge takes a Date here and writes it as UTCTime, though its types say string.
      { type: OID.signingTime, value: date as unknown as string },
    ],
  });
  message.sign({ detached: true });
  return fromBinary(forge.asn1.toDer(message.toAsn1()).getBytes());
};

/**
 * Signs the PDF: adds the signature field, then fills in the byte range and the signature over
 * everything but the signature itself. Returns the signed PDF.
 */
export const signPdf = (
  pdf: Uint8Array,
  identity: SigningIdentity,
  details: Omit<SignatureInfo, "name">,
): Promise<Signed<Uint8Array>> => asResult(() => sign(pdf, identity, details));

const sign = async (
  pdf: Uint8Array,
  identity: SigningIdentity,
  details: Omit<SignatureInfo, "name">,
): Promise<Uint8Array> =>
  addSignaturePlaceholder(pdf, { ...details, name: identity.name }, (prepared, signatureAt) =>
    fillSignature(prepared, signatureAt, identity, details.date),
  );

/** Füllt /ByteRange und /Contents aus; die Länge bleibt, geprüft wird das Ergebnis in `appendUpdate`. */
const fillSignature = (
  prepared: Uint8Array,
  signatureAt: number,
  identity: SigningIdentity,
  date: Date,
): Uint8Array => {
  const { byteRange, rangeEnd, start, end } = findPlaceholder(prepared, signatureAt);
  const range: ByteRange = [0, start, end, prepared.length - end];
  const signed = prepared.slice();
  signed.set(fromBinary(byteRangeText(range, rangeEnd - byteRange)), byteRange);

  const signature = pkcs7(signedBytes(signed, range), identity, date);
  if (signature.length > SIGNATURE_BYTES)
    refuse("Die Signatur passt nicht in ihren Platz.", "signature_does_not_fit");
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  signed.set(fromBinary(hex.padEnd(SIGNATURE_BYTES * 2, "0")), start + 1);
  return signed;
};
