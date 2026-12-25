import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readIdentity } from "../src";
import { makeP12 } from "./identity";
import { openssl, tempDir } from "./openssl";

/**
 * Das Passwort einer Datei aus OpenSSL (#277): Für die Prüfsumme und die älteren Verfahren gilt es als
 * BMPString (RFC 7292, Anhang B.1), für PBES2 als UTF-8.
 */

const DES = ["-keypbe", "PBE-SHA1-3DES", "-certpbe", "PBE-SHA1-3DES"];
const KINDS: [string, string[]][] = [
  ["OpenSSL's defaults", []],
  ["certificates left open", ["-certpbe", "NONE"]],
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
