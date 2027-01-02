import forge from "node-forge";
import { PDFHexString, PDFString } from "pdf-lib";
import { type ByteRange, latin1, signedBytes } from "./bytes";
import { type DigestName, digestOf, forgeDigest, namesOtherCertificate, readSignedData } from "./cms";
import { nameOf } from "./identity";

/** What a signature in a PDF says, and whether it holds. */
export type SignatureCheck = {
  signer: string;
  /** The signing time the signature carries, if any. */
  signedAt: Date | null;
  reason: string | null;
  location: string | null;
  issuer: string;
  /** The certificate signed itself: nobody vouches for who it names. */
  selfSigned: boolean;
  /** The signed bytes are unchanged and the signature belongs to the certificate. */
  intact: boolean;
  /** The signature covers the whole file: nothing was added after signing. */
  coversWholeFile: boolean;
  /** Why the signature does not hold, if it does not. */
  problem: string | null;
};

/**
 * Ohne die Backslashs vor einem Zeilenende und das Zeilenende selbst (ISO 32000-1, 7.3.4.2). pdf-lib ließe von CR LF das
 * LF stehen.
 */
const withoutLineContinuations = (literal: string): string =>
  literal.replace(/\\(\r\n|[\s\S])/g, (sequence, next: string) => (/^[\r\n]/.test(next) ? "" : sequence));

/**
 * The text of a string in the signature dictionary's text, e.g. /Reason: a literal string with
 * its escapes, or a hex string as signPdf writes them (ISO 32000-1 7.3.4). Eine ohne schließende Klammer reicht bis
 * zum Schluss und zählt nicht; sonst suchte jede weitere den ganzen Rest noch einmal ab.
 */
const dictionaryString = (dictionary: string, key: string): string | null => {
  const match = new RegExp(
    `/${key}\\s*(?:\\(([^\\\\)]*(?:\\\\[\\s\\S][^\\\\)]*)*)(\\)|\\\\?$)|<([0-9A-Fa-f\\s]*)>)`,
  ).exec(dictionary);
  const [, literal, end, hex] = match ?? [];
  if (literal !== undefined && end === ")")
    return PDFString.of(withoutLineContinuations(literal)).decodeText();
  if (hex !== undefined) return PDFHexString.of(hex.replace(/\s/g, "")).decodeText();
  return null;
};

/** /M, wo PAdES die behauptete Zeit verlangt (ETSI EN 319 142-1, 6.3 g); null, wenn es kein Datum ist (7.9.4). */
const dictionaryDate = (dictionary: string): Date | null => {
  const text = dictionaryString(dictionary, "M");
  try {
    const date = text === null ? null : PDFString.of(text).decodeDate();
    // pdf-lib gibt für einen 13. Monat ein ungültiges Date; beim Formatieren würfe es.
    return date && !Number.isNaN(date.getTime()) ? date : null;
  } catch {
    return null;
  }
};

/** signingTime (RFC 5652, 11.3); null, wenn es kein Datum ist: node-forge gibt dann ein ungültiges Date. */
const signingDate = (value: string): Date | null => {
  const date = forge.asn1.utcTimeToDate(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** What the CMS signature itself says; the rest stands in the signature dictionary. */
type Checked = Pick<SignatureCheck, "intact" | "problem" | "signedAt"> & {
  certificate: forge.pki.Certificate | undefined;
};

const DIGEST_NAMES: Record<string, DigestName> = {
  [forge.pki.oids.sha256 as string]: "SHA-256",
  [forge.pki.oids.sha384 as string]: "SHA-384",
  [forge.pki.oids.sha512 as string]: "SHA-512",
  [forge.pki.oids.sha1 as string]: "SHA-1",
};

/** Der Hash der Bytes, die ein /ByteRange nennt. */
type RangeDigest = (range: ByteRange, name: DigestName) => Promise<string>;

/** Rechnet jeden Bereich je Verfahren einmal, auch wenn ihn mehrere Signaturen nennen. */
const rangeDigestOf = (pdf: Uint8Array): RangeDigest => {
  const known = new Map<string, Promise<string>>();
  return (range, name) => {
    const key = `${name} ${range.join(" ")}`;
    const digest = known.get(key) ?? digestOf(signedBytes(pdf, range), name);
    known.set(key, digest);
    return digest;
  };
};

const NOT_CERTIFICATES = "Die Signatur passt nicht zum Zertifikat.";

/** Ob der RSA-Schlüssel des Zertifikats die signierten Attribute unterschrieben hat. */
const verifies = (certificate: forge.pki.Certificate, digest: string, signature: string): boolean => {
  try {
    return (certificate.publicKey as forge.pki.rsa.PublicKey).verify(digest, signature);
  } catch {
    return false;
  }
};

/**
 * Checks one CMS signature (RFC 5652; PKCS#7 in RFC 2315 reads the same): the digest of the signed
 * bytes against the messageDigest attribute, and the signer's RSA signature over the attributes, with
 * the certificate the signature carries, which has to be the one a signed attribute names, if any does.
 */
const checkCms = async (
  der: string,
  rangeDigest: (name: DigestName) => Promise<string>,
): Promise<Checked> => {
  const { signer } = readSignedData(forge.asn1.fromDer(der));
  const digest = DIGEST_NAMES[signer.digest];
  const certificate = signer.certificate && forge.pki.certificateFromAsn1(signer.certificate);
  if (!signer.attributes || !certificate || !digest) {
    return {
      certificate,
      intact: false,
      problem: "Die Signatur hat eine Form, die Schreibzeug nicht prüfen kann.",
      signedAt: null,
    };
  }
  const messageDigest = signer.attributes.get(forge.pki.oids.messageDigest as string)?.value;
  const signingTime = signer.attributes.get(forge.pki.oids.signingTime as string);
  const signedAt = signingTime ? signingDate(signingTime.value as string) : null;

  if (messageDigest !== (await rangeDigest(digest))) {
    return { certificate, intact: false, problem: "Das PDF wurde nach dem Signieren verändert.", signedAt };
  }
  const attributesDigest = forgeDigest(digest, signer.signedAttributes).digest().getBytes();
  const intact = verifies(certificate, attributesDigest, signer.signature) && !namesOtherCertificate(signer);
  return { certificate, intact, problem: intact ? null : NOT_CERTIFICATES, signedAt };
};

/**
 * The DER signature without the zeros that fill the rest of /Contents. Its length is the one its
 * outer header states (X.690 8.1.3): the signature itself may end in a zero byte.
 */
const withoutPadding = (bytes: string): string => {
  const first = bytes.charCodeAt(1);
  if (first < 0x80) return bytes.slice(0, 2 + first);
  const count = first & 0x7f;
  // An indefinite length (0x80) is not DER; the parser is left to refuse it.
  if (count === 0) return bytes;
  const contentLength = Array.from(bytes.slice(2, 2 + count)).reduce(
    (sum, char) => sum * 256 + char.charCodeAt(0),
    0,
  );
  return bytes.slice(0, 2 + count + contentLength);
};

/** At most this many signatures are checked: a few /ByteRange entries must not cost a lot of work. */
export const MAX_SIGNATURES = 32;
/** The largest /Contents read, in bytes: room for a PAdES signature with its certificates. */
const MAX_CONTENTS_BYTES = 128 * 1024;

const UNREADABLE = "Die Signatur lässt sich nicht lesen.";
const UNSIGNED_DATA = "Neben der Signatur stehen ungeprüfte Daten.";

const refused = (problem: string): Checked => ({
  certificate: undefined,
  intact: false,
  problem,
  signedAt: null,
});

/**
 * A ByteRange as signers write it (ISO 32000-1 12.8.1): from the start of the file up to the
 * /Contents string and from its end on, inside the file, with a gap of bounded size.
 */
const isSaneRange = ([a, b, c, d]: ByteRange, size: number): boolean =>
  a === 0 && b > 0 && c > b && c - b <= 2 * MAX_CONTENTS_BYTES + 2 && c + d <= size;

/**
 * Whether the /ByteRange at `matchIndex` and its gap are in one object, as in a signature dictionary
 * (12.8.1). A PDF can bring the same range elsewhere, its numbers worked out before signing: that is no
 * second signature, and the text beside it is not the signer's reason.
 */
const inOneObject = (text: string, matchIndex: number, [, gapStart, gapEnd]: ByteRange): boolean =>
  !text.slice(Math.min(matchIndex, gapEnd), Math.max(matchIndex, gapStart)).includes("endobj");

/**
 * The signature in the gap, or why it cannot hold: the gap is exactly one hex string, and after
 * the DER signature it holds only zero padding, so nothing unsigned can ride along.
 */
const signatureInGap = (gap: string): { der: string } | { problem: string } => {
  if (!/^<(?:[0-9A-Fa-f]{2})*>$/.test(gap)) return { problem: UNREADABLE };
  const hex = gap.slice(1, -1);
  const der = withoutPadding(forge.util.hexToBytes(hex));
  return /^0*$/.test(hex.slice(2 * der.length)) ? { der } : { problem: UNSIGNED_DATA };
};

/** The signature dictionary's text without the gap: only what the signature covers. */
const signedDictionary = (text: string, matchIndex: number, [, b, c, d]: ByteRange): string => {
  const start = text.lastIndexOf("<<", matchIndex);
  const found = text.indexOf(">>", c);
  const end = found < 0 ? c : Math.min(found, c + d);
  return text.slice(Math.min(start < 0 ? b : start, b), b) + text.slice(c, end);
};

const checkOne = async (
  pdf: Uint8Array,
  text: string,
  matchIndex: number,
  range: ByteRange,
  rangeDigest: RangeDigest,
): Promise<SignatureCheck> => {
  const sane = isSaneRange(range, pdf.length) && inOneObject(text, matchIndex, range);
  const inGap = sane ? signatureInGap(text.slice(range[1], range[2])) : { problem: UNREADABLE };
  let checked: Checked;
  try {
    checked =
      "der" in inGap ? await checkCms(inGap.der, (name) => rangeDigest(range, name)) : refused(inGap.problem);
  } catch {
    checked = refused(UNREADABLE);
  }
  const { certificate } = checked;
  const dictionary = sane ? signedDictionary(text, matchIndex, range) : "";
  return {
    signer: certificate ? nameOf(certificate.subject) : "Unbekannt",
    signedAt: checked.signedAt ?? dictionaryDate(dictionary),
    reason: dictionaryString(dictionary, "Reason"),
    location: dictionaryString(dictionary, "Location"),
    issuer: certificate ? nameOf(certificate.issuer) : "Unbekannt",
    selfSigned: certificate ? certificate.isIssuer(certificate) : false,
    intact: checked.intact,
    coversWholeFile: range[2] + range[3] === pdf.length,
    problem: checked.problem,
  };
};

/**
 * Ob das PDF schon eine Signatur trägt, auch eine, die sich nicht lesen lässt: Jede nennt ihre /ByteRange
 * im Klartext, denn beim Signieren wird sie in den fertigen Bytes ausgefüllt (12.8.1).
 */
export const hasSignature = (pdf: Uint8Array): boolean => latin1(pdf).includes("/ByteRange");

/**
 * Every signature in the PDF, in file order, each checked, at most MAX_SIGNATURES. A ByteRange
 * that is not one a signer writes counts as an unreadable signature, before any of it is decoded.
 */
export const checkSignatures = async (pdf: Uint8Array): Promise<SignatureCheck[]> => {
  const text = latin1(pdf);
  const rangeDigest = rangeDigestOf(pdf);
  const checks: SignatureCheck[] = [];
  for (const match of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) {
    if (checks.length >= MAX_SIGNATURES) break;
    // Eine nach der anderen: Jede braucht eine Kopie der signierten Bytes.
    checks.push(
      await checkOne(pdf, text, match.index, match.slice(1, 5).map(Number) as ByteRange, rangeDigest),
    );
  }
  return checks;
};
