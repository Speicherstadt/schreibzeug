import { createHash, randomBytes, verify, X509Certificate } from "node:crypto";
import forge from "node-forge";
import {
  type Asn1,
  asn1True,
  child,
  children,
  content,
  integer,
  isTagged,
  octets,
  readObjectId,
  sequence,
  toDer,
} from "./asn1";
import { fromBinary, toBinary } from "./bytes";
import { namesOtherCertificate, readSignedData, type SignerInfo, sha256Algorithm } from "./cms";

/**
 * Zeitstempel nach RFC 3161: die Anfrage an den Dienst und die Prüfung seiner Antwort. Das Holen über
 * HTTP macht der Server (apps/server signing/timestamp.ts). Eigener Einstieg des Pakets, weil er
 * `node:crypto` braucht: Dienste signieren auch mit EC-Schlüsseln, die node-forge nicht kennt.
 */

const OID = {
  /** id-ct-TSTInfo (RFC 3161, 2.4.2). */
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  messageDigest: "1.2.840.113549.1.9.4",
} as const;

const HASHES: Record<string, string> = {
  "2.16.840.1.101.3.4.2.1": "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
};

const imprintOf = (signature: Uint8Array): Asn1 =>
  sequence(sha256Algorithm(), octets(createHash("sha256").update(signature).digest("latin1")));

/** TimeStampReq (2.4.1) zum Wert der Signatur, mit Nonce (hex) und der Bitte um das Zertifikat (certReq). */
export const timestampQuery = (signature: Uint8Array): { der: Uint8Array; nonce: string } => {
  // 64 Bit (2.4.1); das erste Byte 40 bis 7f, damit die Zahl positiv ist und ihre Länge behält.
  const bytes = randomBytes(8);
  bytes[0] = ((bytes[0] ?? 0) & 0x3f) | 0x40;
  const nonce = integer(bytes.toString("latin1"));
  const query = sequence(integer("\x01"), imprintOf(signature), nonce, asn1True());
  return { der: fromBinary(toDer(query)), nonce: bytes.toString("hex") };
};

/** Warum eine Antwort nicht taugt; nur fürs Protokoll des Servers. */
export type TimestampReply = { ok: true; value: Uint8Array } | { ok: false; reason: string };

const refused = (reason: string): TimestampReply => ({ ok: false, reason });

/** Ob der Dienst das Token signiert hat, mit dem Zertifikat, das es selbst mitbringt. */
const isSigned = (tstInfo: string, signer: SignerInfo): boolean => {
  const hash = HASHES[signer.digest];
  const digest = signer.attributes?.get(OID.messageDigest);
  if (!hash || !digest || !signer.certificate) return false;
  if (createHash(hash).update(tstInfo, "latin1").digest("latin1") !== content(digest)) return false;
  const { publicKey } = new X509Certificate(Buffer.from(toDer(signer.certificate), "latin1"));
  return verify(
    hash,
    Buffer.from(signer.signedAttributes, "latin1"),
    publicKey,
    Buffer.from(signer.signature, "latin1"),
  );
};

const checkReply = (reply: Uint8Array, signature: Uint8Array, nonce: string): TimestampReply => {
  const response = forge.asn1.fromDer(toBinary(reply));
  // PKIStatus 0 granted, 1 grantedWithMods; alles andere kommt ohne Token (2.4.2).
  const status = forge.util.bytesToHex(content(child(child(response, 0), 0))).replace(/^0(?=.)/, "");
  if (status !== "0" && status !== "1") return refused(`status ${status}`);
  const token = child(response, 1);
  const { contentType, content: tstInfo, signer } = readSignedData(token);
  if (contentType !== OID.tstInfo || tstInfo === null) return refused("unreadable");
  // TSTInfo: version, policy, messageImprint, serialNumber, genTime, [accuracy, ordering, nonce, …]
  const fields = children(forge.asn1.fromDer(tstInfo));
  if (
    toDer(imprintWithoutParameters(child(fields[2], 0), child(fields[2], 1))) !== toDer(imprintOf(signature))
  )
    return refused("imprint");
  const answered = fields
    .slice(5)
    .find((field) => !isTagged(field, 0) && field.type === forge.asn1.Type.INTEGER);
  if (!answered || forge.util.bytesToHex(content(answered)) !== nonce) return refused("nonce");
  if (!isSigned(tstInfo, signer)) return refused("signature");
  if (namesOtherCertificate(signer)) return refused("certificate");
  return { ok: true, value: fromBinary(toDer(token)) };
};

/** Der Dienst darf NULL als Parameter des Hashs schreiben, wo die Anfrage keine hatte (RFC 5754, 2). */
const imprintWithoutParameters = (algorithm: Asn1, hash: Asn1): Asn1 =>
  readObjectId(child(algorithm, 0)) === readObjectId(child(sha256Algorithm(), 0))
    ? sequence(sha256Algorithm(), hash)
    : sequence(algorithm, hash);

/**
 * Prüft die Antwort (TimeStampResp, 2.4.2), wie es die anfragende Seite muss (2.2): Status, was
 * gestempelt ist, die Nonce, die Signatur des Dienstes und ob sein Zertifikat das ist, das er signiert
 * nennt; nennt er es mit einem anderen Hash als SHA-256 (SHA-1 vor RFC 5816, SHA-384 oder SHA-512), bleibt das offen. Nicht geprüft wird, ob man dem Zertifikat
 * trauen kann; das entscheidet, wer das PDF liest. Gibt das TimeStampToken als DER.
 */
export const readTimestampReply = (
  reply: Uint8Array,
  signature: Uint8Array,
  nonce: string,
): TimestampReply => {
  try {
    return checkReply(reply, signature, nonce);
  } catch {
    return refused("unreadable");
  }
};
