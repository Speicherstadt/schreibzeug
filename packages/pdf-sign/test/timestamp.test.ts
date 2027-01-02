import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, type SigningIdentity, signPdf } from "../src";
import { readTimestampReply, timestampQuery } from "../src/timestamp";
import { makeP12 } from "./identity";
import { makeTsa, openssl, type TestTsa } from "./openssl";
import { formular, hasPoppler, tempFile, withDecoy } from "./pdfs";

/**
 * Zeitstempel nach RFC 3161, von OpenSSL ausgestellt (`openssl ts`): Anfrage und Antwort sind so
 * nicht nur von pdf-sign selbst gelesen. Geprüft wird, was die anfragende Seite prüfen muss (2.2).
 */

const signature = Uint8Array.from({ length: 256 }, (_, i) => i);
let rsa: TestTsa;
let ec: TestTsa;
let anna: SigningIdentity;

/** Der Zeitstempeldienst, wie ihn signPdf fragt; er stellt über genau die übergebene Signatur aus. */
const stamp = async (value: Uint8Array) => {
  const query = timestampQuery(value);
  const token = readTimestampReply(rsa.reply(query.der), value, query.nonce);
  return token.ok ? token.value : null;
};

beforeAll(async () => {
  rsa = makeTsa("rsa");
  ec = makeTsa("ec");
  const read = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
  if (!read.ok) throw new Error(read.error);
  anna = read.value;
}, 60_000);

describe("a timestamp (RFC 3161)", () => {
  it("asks for the SHA-256 of the signature, with a nonce and the certificate", () => {
    const { der, nonce } = timestampQuery(signature);
    writeFileSync(join(rsa.dir, "asked.tsq"), der);
    const shown = openssl(rsa.dir, "ts", "-query", "-in", "asked.tsq", "-text");
    expect(shown).toContain("Hash Algorithm: sha256");
    expect(shown).toContain("Certificate required: yes");
    expect(shown).toMatch(new RegExp(`Nonce: 0x0*${nonce.replace(/^0+/, "")}`, "i"));
    expect(timestampQuery(signature).nonce).not.toBe(nonce);
  });

  it("takes the token of a service with an RSA or an EC key, and OpenSSL verifies the token", () => {
    for (const tsa of [rsa, ec]) {
      const query = timestampQuery(signature);
      const token = readTimestampReply(tsa.reply(query.der), signature, query.nonce);
      if (!token.ok) throw new Error(token.reason);
      writeFileSync(join(tsa.dir, "token.der"), token.value);
      writeFileSync(join(tsa.dir, "signature"), signature);
      expect(
        openssl(
          tsa.dir,
          ...["ts", "-verify", "-data", "signature", "-in", "token.der", "-token_in", "-CAfile", "tsa.pem"],
        ),
      ).toContain("Verification: OK");
    }
  });

  it("takes a token that was granted with modifications (RFC 3161, 2.4.2: PKIStatus 1)", () => {
    const query = timestampQuery(signature);
    const reply = rsa.reply(query.der);
    // TimeStampResp 30 82 LL LL, PKIStatusInfo 30 03, status 02 01 00; der Status ist nicht signiert.
    expect([...reply.subarray(4, 9)]).toEqual([0x30, 3, 2, 1, 0]);
    reply[8] = 1;
    expect(readTimestampReply(reply, signature, query.nonce).ok).toBe(true);
  });

  it("takes a token whose hash algorithm carries NULL as parameters (RFC 5754, 2: MUST accept)", () => {
    const query = timestampQuery(signature);
    // OpenSSL übernimmt den Algorithmus aus der Anfrage: Mit NULL gefragt, steht NULL im Token.
    const oid = "0609608648016503040201";
    const asked = Buffer.from(query.der).toString("hex");
    const [, version = "", rest = ""] = new RegExp(`^30..(020101)302f300b${oid}(.*)$`).exec(asked) ?? [];
    const body = `${version}3031300d${oid}0500${rest}`;
    const length = (body.length / 2).toString(16).padStart(2, "0");
    const reply = rsa.reply(new Uint8Array(Buffer.from(`30${length}${body}`, "hex")));
    expect(Buffer.from(reply).toString("hex")).toContain(`300d${oid}05000420`);
    expect(readTimestampReply(reply, signature, query.nonce).ok).toBe(true);
  });

  it("rejects a token for something else, for another request, a changed one and a refusal", () => {
    const query = timestampQuery(signature);
    const reply = rsa.reply(query.der);
    const reasonOf = (...args: Parameters<typeof readTimestampReply>) => {
      const read = readTimestampReply(...args);
      return read.ok ? null : read.reason;
    };
    expect(reasonOf(reply, signature, query.nonce)).toBeNull();
    expect(reasonOf(reply, signature.slice(1), query.nonce)).toBe("imprint");
    expect(reasonOf(reply, signature, timestampQuery(signature).nonce)).toBe("nonce");
    // Die Zeit im TSTInfo geändert: der Hash im signierten Attribut passt nicht mehr.
    const text = Buffer.from(reply).toString("latin1");
    const time = /20\d{12}Z/.exec(text);
    if (!time) throw new Error("Keine Zeit in der Antwort.");
    const later = Buffer.from(reply);
    later.write("2099", time.index, "latin1");
    expect(reasonOf(new Uint8Array(later), signature, query.nonce)).toBe("signature");
    // Das letzte Byte gehört zur Signatur des Dienstes.
    const broken = reply.slice();
    broken[broken.length - 1] = (broken.at(-1) ?? 0) ^ 1;
    expect(reasonOf(broken, signature, query.nonce)).toBe("signature");
    // PKIStatus 2, rejection, ohne Token (2.4.2).
    expect(reasonOf(Uint8Array.from([0x30, 5, 0x30, 3, 2, 1, 2]), signature, query.nonce)).toBe("status 2");
    expect(reasonOf(new TextEncoder().encode("<html>"), signature, query.nonce)).toBe("unreadable");
    expect(reasonOf(new Uint8Array(), signature, query.nonce)).toBe("unreadable");
  });

  it("rejects a token that comes with another certificate for the service's key (RFC 3161, 2.2)", () => {
    const query = timestampQuery(signature);
    const reply = Buffer.from(rsa.reply(query.der));
    const certificateOf = (file: string) => {
      openssl(rsa.dir, "x509", "-in", file, "-outform", "DER", "-out", "certificate.der");
      return readFileSync(join(rsa.dir, "certificate.der"));
    };
    const own = certificateOf("tsa.pem");
    // Dieselbe Seriennummer, derselbe Name und Schlüssel, nur eine andere Laufzeit: gleich lang.
    const serial = openssl(rsa.dir, "x509", "-in", "tsa.pem", "-noout", "-serial").trim().split("=")[1];
    openssl(
      rsa.dir,
      ...["req", "-x509", "-key", "tsa.key", "-out", "other.pem", "-days", "100", "-config", "tsa.cnf"],
      ...["-extensions", "tsa_ext", "-set_serial", `0x${serial}`],
    );
    const other = certificateOf("other.pem");
    expect(other).toHaveLength(own.length);
    const at = reply.indexOf(own);
    expect(at).toBeGreaterThan(0);
    other.copy(reply, at);
    expect(readTimestampReply(new Uint8Array(reply), signature, query.nonce)).toEqual({
      ok: false,
      reason: "certificate",
    });
  });

  it("goes into the signature of a PDF, which stays valid and is then no larger than its place", async () => {
    const asked: Uint8Array[] = [];
    const signed = await signPdf(formular, anna, {
      date: new Date("2026-12-24T10:15:00Z"),
      timestamp: (value) => {
        asked.push(value);
        return stamp(value);
      },
    });
    if (!signed.ok) throw new Error(signed.error);
    // Der Wert der RSA-Signatur, ohne Tag und Länge (ETSI EN 319 122-1, 5.3).
    expect(asked.map((value) => value.length)).toEqual([256]);
    expect(await checkSignatures(signed.value)).toMatchObject([{ intact: true, coversWholeFile: true }]);
    const text = new TextDecoder("latin1").decode(signed.value);
    const [, start = 0, end = 0] = (/\/ByteRange \[0 (\d+) (\d+) \d+\]/.exec(text) ?? []).map(Number);
    writeFileSync(join(rsa.dir, "cms.der"), Buffer.from(text.slice(start + 1, end - 1), "hex"));
    expect(openssl(rsa.dir, "asn1parse", "-inform", "DER", "-in", "cms.der")).toContain(
      ":id-smime-aa-timeStampToken",
    );
    if (hasPoppler("pdfsig") || process.env.CI) {
      const { execFileSync } = await import("node:child_process");
      expect(execFileSync("pdfsig", [tempFile(signed.value, "zeit.pdf")], { encoding: "utf8" })).toContain(
        "Signature Validation: Signature is Valid.",
      );
    }
  });

  it("goes with the signature into its field, not into a place the PDF itself brings in its trailer", async () => {
    const signed = await signPdf(await withDecoy(), anna, {
      date: new Date("2026-12-24T10:15:00Z"),
      reason: "Vertrag",
      timestamp: stamp,
    });
    if (!signed.ok) throw new Error(signed.error);
    expect(await checkSignatures(signed.value)).toMatchObject([
      { reason: "Vertrag", intact: true, coversWholeFile: true },
    ]);
    // id-aa-timeStampToken (1.2.840.113549.1.9.16.2.14), einmal.
    const text = new TextDecoder("latin1").decode(signed.value);
    expect(text.match(/060b2a864886f70d010910020e/g)).toHaveLength(1);
    if (hasPoppler("pdfsig") || process.env.CI) {
      const { execFileSync } = await import("node:child_process");
      const shown = execFileSync("pdfsig", [tempFile(signed.value, "koeder.pdf")], { encoding: "utf8" });
      expect(shown).toContain("Signature is Valid.");
      expect(shown).toContain("Total document signed");
    }
  });

  it("does not sign without the timestamp it was asked to add", async () => {
    const refused = await signPdf(formular, anna, { date: new Date(), timestamp: async () => null });
    expect(refused).toMatchObject({ ok: false, code: "no_timestamp" });
  });
});
