import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OpenSSL als unabhängige Gegenstelle: Es prüft, was pdf-sign schreibt, und ist der
 * Zeitstempeldienst der Tests. Alle Schlüssel und Zertifikate entstehen beim Testlauf.
 */
export const openssl = (dir: string, ...args: string[]): string =>
  execFileSync("openssl", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const tempDir = () => mkdtempSync(join(tmpdir(), "pdf-sign-openssl-"));

const CONFIG = `
[req]
distinguished_name = dn
prompt = no
[dn]
CN = Test-TSA
[tsa_ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,timeStamping
[tsa]
default_tsa = tsa_config
[tsa_config]
serial = serial
crypto_device = builtin
signer_digest = sha256
default_policy = 1.2.3.4.1
digests = sha256
accuracy = secs:1
ess_cert_id_alg = sha256
`;

export type TestTsa = {
  dir: string;
  /** Beantwortet eine Anfrage (RFC 3161 2.4.1) mit einer Antwort (2.4.2), beide DER. */
  reply: (query: Uint8Array) => Uint8Array;
};

/** Ein Zeitstempeldienst mit eigenem, selbst signiertem Zertifikat (RFC 3161 2.3: nur timeStamping). */
export const makeTsa = (key: "rsa" | "ec" = "rsa"): TestTsa => {
  const dir = tempDir();
  writeFileSync(join(dir, "tsa.cnf"), CONFIG);
  writeFileSync(join(dir, "serial"), "01\n");
  const newKey =
    key === "rsa" ? ["-newkey", "rsa:2048"] : ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256"];
  openssl(
    dir,
    ...["req", "-x509", ...newKey, "-nodes", "-keyout", "tsa.key", "-out", "tsa.pem", "-days", "3650"],
    ...["-config", "tsa.cnf", "-extensions", "tsa_ext"],
  );
  return {
    dir,
    reply: (query) => {
      writeFileSync(join(dir, "query.tsq"), query);
      openssl(
        dir,
        ...["ts", "-reply", "-config", "tsa.cnf", "-queryfile", "query.tsq", "-out", "reply.tsr"],
        ...["-inkey", "tsa.key", "-signer", "tsa.pem"],
      );
      return new Uint8Array(readFileSync(join(dir, "reply.tsr")));
    },
  };
};
