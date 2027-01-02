import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checkSignatures, readIdentity, signPdf } from "../src";
import { makeP12 } from "./identity";
import { openssl, tempDir } from "./openssl";
import { formular, signatureParts } from "./pdfs";

/** Signaturen anderer Programme, mit den Hashverfahren, die `signPdf` selbst nicht schreibt; OpenSSL macht sie. */

const dir = tempDir();
let template: Uint8Array;

beforeAll(async () => {
  const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
  if (!identity.ok) throw new Error(identity.error);
  const signed = await signPdf(formular, identity.value, { date: new Date("2026-12-24T10:15:00Z") });
  if (!signed.ok) throw new Error(signed.error);
  template = signed.value;
  const request = ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-subj", "/CN=Berta"];
  openssl(dir, ...request, "-keyout", "berta.key", "-out", "berta.pem");
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Das signierte Formular mit Bertas Signatur statt Annas, über dieselben Bytes. */
const signedWith = (digest: string): Uint8Array => {
  const { data, start, end } = signatureParts(template);
  writeFileSync(join(dir, "data"), data);
  const signer = ["-signer", "berta.pem", "-inkey", "berta.key", "-md", digest];
  openssl(dir, "cms", "-sign", "-binary", "-in", "data", ...signer, "-outform", "DER", "-out", "sig.der");
  const hex = readFileSync(join(dir, "sig.der")).toString("hex");
  const pdf = template.slice();
  pdf.set(new TextEncoder().encode(hex.padEnd(end - start - 2, "0")), start + 1);
  return pdf;
};

describe.each([
  ["mit WebCrypto", true],
  ["ohne WebCrypto, wie im Browser ohne HTTPS", false],
])("checkSignatures %s", (_name, webCrypto) => {
  it.each(["sha1", "sha256", "sha384", "sha512"])("prüft eine Signatur mit %s", async (digest) => {
    const pdf = signedWith(digest);
    const changed = pdf.slice();
    changed[new TextDecoder("latin1").decode(pdf).indexOf("Auftragsformular")] = "B".charCodeAt(0);
    if (!webCrypto) vi.stubGlobal("crypto", undefined);
    expect(await checkSignatures(pdf)).toMatchObject([{ signer: "Berta", intact: true, problem: null }]);
    expect(await checkSignatures(changed)).toMatchObject([
      { intact: false, problem: "Das PDF wurde nach dem Signieren verändert." },
    ]);
  });

  it("nennt ein Verfahren, das es nicht prüfen kann", async () => {
    const pdf = signedWith("sha224");
    if (!webCrypto) vi.stubGlobal("crypto", undefined);
    expect(await checkSignatures(pdf)).toMatchObject([
      { intact: false, problem: "Die Signatur hat eine Form, die Schreibzeug nicht prüfen kann." },
    ]);
  });
});
