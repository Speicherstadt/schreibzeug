import { type ByteRange, fromBinary, latin1, signedBytes } from "./bytes";
import { refuseTimestamp, signCms, type Timestamp } from "./cms";
import type { SigningIdentity } from "./identity";
import {
  addSignaturePlaceholder,
  BYTE_RANGE_PLACEHOLDER,
  SIGNATURE_BYTES,
  type SignatureInfo,
} from "./placeholder";
import { asResult, refuse, type Signed } from "./refusal";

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

/** What the signature says beside who signs, and where its timestamp comes from, if it gets one. */
export type SignatureDetails = Omit<SignatureInfo, "name"> & { timestamp?: Timestamp | undefined };

/**
 * Signs the PDF: adds the signature field, then fills in the byte range and the signature over
 * everything but the signature itself. Returns the signed PDF.
 */
export const signPdf = (
  pdf: Uint8Array,
  identity: SigningIdentity,
  details: SignatureDetails,
): Promise<Signed<Uint8Array>> => asResult(() => sign(pdf, identity, details));

const sign = (
  pdf: Uint8Array,
  identity: SigningIdentity,
  { timestamp, ...info }: SignatureDetails,
): Promise<Uint8Array> =>
  addSignaturePlaceholder(pdf, { ...info, name: identity.name }, (prepared, signatureAt) =>
    fillSignature(prepared, signatureAt, identity, timestamp),
  );

/** Füllt /ByteRange und /Contents aus; die Länge bleibt, geprüft wird das Ergebnis in `appendUpdate`. */
const fillSignature = async (
  prepared: Uint8Array,
  signatureAt: number,
  identity: SigningIdentity,
  timestamp: Timestamp | undefined,
): Promise<Uint8Array> => {
  const { byteRange, rangeEnd, start, end } = findPlaceholder(prepared, signatureAt);
  const range: ByteRange = [0, start, end, prepared.length - end];
  const signed = prepared.slice();
  signed.set(fromBinary(byteRangeText(range, rangeEnd - byteRange)), byteRange);

  const signature = await signCms(signedBytes(signed, range), identity, timestamp);
  // Ohne Zeitstempel passt dieselbe Signatur, sonst hätte schon das Zertifikat keinen Platz.
  if (signature.length > SIGNATURE_BYTES && timestamp) refuseTimestamp("the signature with it does not fit");
  if (signature.length > SIGNATURE_BYTES)
    refuse("Die Signatur passt nicht in ihren Platz.", "signature_does_not_fit");
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  signed.set(fromBinary(hex.padEnd(SIGNATURE_BYTES * 2, "0")), start + 1);
  return signed;
};
