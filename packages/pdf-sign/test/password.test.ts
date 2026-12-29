import { readFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { beforeAll, describe, expect, it } from "vitest";
import { readIdentity } from "../src";
import {
  type Asn1,
  child,
  children,
  content,
  explicit,
  objectId,
  octets,
  sequence,
  toDer,
} from "../src/asn1";
import { fromBinary, toBinary } from "../src/bytes";
import { makeP12 } from "./identity";
import { openssl, tempDir } from "./openssl";

/**
 * Das Passwort einer Datei aus OpenSSL (#277): Für die Prüfsumme und die älteren Verfahren gilt es als
 * BMPString (RFC 7292, Anhang B.1), für PBES2 als UTF-8.
 */

const DES = ["-keypbe", "PBE-SHA1-3DES", "-certpbe", "PBE-SHA1-3DES"];
const DATA = "1.2.840.113549.1.7.1";
const SECRET_BAG = "1.2.840.113549.1.12.10.1.5";

const KINDS: [string, string[]][] = [
  ["OpenSSL's defaults", []],
  ["certificates left open", ["-certpbe", "NONE"]],
  // Hier hält nur die Prüfsumme ein falsches Passwort auf.
  ["nothing encrypted", ["-keypbe", "NONE", "-certpbe", "NONE"]],
  ["3DES", DES],
  ["-legacy", ["-legacy"]],
];

let dir: string;

const exported = (password: string, options: string[]): Uint8Array => {
  openssl(
    dir,
    ...["pkcs12", "-export", "-in", "anna.pem", "-inkey", "anna.key", "-out", "anna.p12"],
    ...["-passout", `pass:${password}`, ...options],
  );
  return new Uint8Array(readFileSync(join(dir, "anna.p12")));
};

beforeAll(() => {
  dir = tempDir();
  const subject = ["-subj", "/CN=Anna Berger", "-days", "3650"];
  openssl(
    dir,
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "anna.key", "-out", "anna.pem"],
    ...subject,
  );
}, 60_000);

describe.each(KINDS)("the password of a PKCS#12 file: %s", (_kind, options) => {
  it.each(["geheim", "Schlüssel", "Preis€", "pässword🔑"])("%s opens it", async (password) => {
    expect(await readIdentity(exported(password, options), password)).toMatchObject({
      ok: true,
      value: { name: "Anna Berger" },
    });
  });

  it.each([
    ["Schlüssel", "Schlussel"],
    ["geheim", "gehéim"],
  ])("instead of %s, %s is wrong", async (password, other) => {
    expect(await readIdentity(exported(password, options), other)).toMatchObject({
      ok: false,
      code: "wrong_password",
    });
  });
});

it("a file without a checksum opens too", async () => {
  expect(await readIdentity(exported("Schlüssel", ["-nomac"]), "Schlüssel")).toMatchObject({ ok: true });
});

it("a file from node-forge, which leaves the password as it is, still opens", async () => {
  expect(await readIdentity(makeP12("Anna Berger", "Schlüssel"), "Schlüssel")).toMatchObject({ ok: true });
}, 60_000);

it("a file with too many iterations is not called a wrong password", async () => {
  // node-forge liest höchstens 1 000 000 Durchläufe und prüft das vor der Prüfsumme (RFC 7292, 4: MacData).
  const file = forge.asn1.fromDer(toBinary(makeP12("Anna Berger", "geheim")));
  child(child(file, 2), 2).value = forge.asn1.integerToDer(2_000_000).getBytes();
  expect(await readIdentity(fromBinary(toDer(file)), "geheim")).toMatchObject({
    ok: false,
    code: "certificate_unreadable",
    detail: expect.stringContaining("iteration count"),
  });
}, 60_000);

/** Was node-forge mit genau diesem Passwort sagt. */
const forgeSays = (file: Uint8Array, password: string): string => {
  try {
    forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(toBinary(file)), password);
    return "";
  } catch (error) {
    return String(error);
  }
};

it("a wrong password stays wrong when its UTF-8 decrypts to rubbish with a valid padding", async () => {
  // Ohne Prüfsumme trifft etwa jedes 256. falsche Passwort eine gültige Auffüllung (RFC 8018, 6.1.1). Bei CBC
  // ändert ein Byte im vorletzten Block dasselbe Byte im letzten: Eins der 256 trifft sie sicher.
  const p12 = exported("Schlüssel", ["-iter", "1", "-nomac"]);
  const store = forge.asn1.fromDer(content(child(child(child(forge.asn1.fromDer(toBinary(p12)), 1), 1), 0)));
  const keyBag = child(forge.asn1.fromDer(content(child(child(child(store, 1), 1), 0))), 0);
  const encrypted = content(child(child(child(keyBag, 1), 0), 1));
  const at = toBinary(p12).indexOf(encrypted) + encrypted.length - 17;
  const files = Array.from({ length: 256 }, (_, byte) => p12.with(at, byte));
  const refused = files.filter((file) => forgeSays(file, "Schlössel").includes("wrong password"));
  expect(refused.length).toBeGreaterThan(250);
  const codes = await Promise.all(refused.map((file) => readIdentity(file, "Schlössel")));
  expect(codes.filter((read) => read.ok || read.code !== "wrong_password")).toEqual([]);
});

it.each([
  ["3DES", "geheim", DES],
  ["3DES", "Schlüssel", DES],
  // Hier entschlüsselt erst das Passwort in UTF-8.
  ["PBES2", "Schlüssel", []],
])("a file it cannot read is not called a wrong password: %s, %s", async (_kind, password, options) => {
  // Hinter Zertifikat und Schlüssel ein Beutel mit einem fremden Geheimnis (RFC 7292, 4.2.5), ohne Prüfsumme.
  const data = (value: Asn1) => sequence(objectId(DATA), explicit(octets(toDer(value))));
  const file = forge.asn1.fromDer(toBinary(exported(password, [...options, "-nomac"])));
  const contents = forge.asn1.fromDer(content(child(child(child(file, 1), 1), 0)));
  const secret = sequence(objectId(SECRET_BAG), explicit(octets("geheim")));
  const changed = sequence(child(file, 0), data(sequence(...children(contents), data(sequence(secret)))));
  expect(await readIdentity(fromBinary(toDer(changed)), password)).toMatchObject({
    ok: false,
    code: "certificate_unreadable",
    detail: "Unsupported PKCS#12 SafeBag type.",
  });
});
