import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { checkSignatures, readIdentity, signPdf } from "../src";
import { openssl, tempDir } from "./openssl";
import { formular } from "./pdfs";

/** Ein selbst signiertes Zertifikat, dessen Name mit `mask` kodiert ist (openssl-req, `string_mask`), als .p12. */
const makeNamed = (field: "CN" | "O", name: string, mask: string): Uint8Array => {
  const dir = tempDir();
  writeFileSync(
    join(dir, "req.cnf"),
    `[req]\ndistinguished_name = dn\nprompt = no\nutf8 = yes\nstring_mask = ${mask}\n[dn]\n${field} = ${name}\n`,
  );
  openssl(
    dir,
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "cert.pem"],
    ...["-days", "3650", "-config", "req.cnf"],
  );
  openssl(
    dir,
    ...["pkcs12", "-export", "-inkey", "key.pem", "-in", "cert.pem", "-out", "store.p12"],
    ...["-passout", "pass:geheim"],
  );
  return new Uint8Array(readFileSync(join(dir, "store.p12")));
};

const signedBy = async (p12: Uint8Array) => {
  const identity = await readIdentity(p12, "geheim");
  if (!identity.ok) throw new Error(identity.error);
  const signed = await signPdf(formular, identity.value, { date: new Date("2026-12-24T10:15:00Z") });
  if (!signed.ok) throw new Error(signed.error);
  return { name: identity.value.name, pdf: signed.value };
};

/** `/Name` im Signatur-Dictionary (ISO 32000-1, Tabelle 252), das andere Programme anzeigen. */
const nameInPdf = async (pdf: Uint8Array): Promise<string | undefined> => {
  const objects = (await PDFDocument.load(pdf)).context.enumerateIndirectObjects();
  for (const [, object] of objects) {
    if (!(object instanceof PDFDict) || object.get(PDFName.of("Type")) !== PDFName.of("Sig")) continue;
    return object.lookup(PDFName.of("Name"), PDFHexString).decodeText();
  }
};

describe("the name in a certificate", () => {
  // Die Kodierungen, die RFC 5280 (4.1.2.4, DirectoryString) für Namen kennt: heute UTF-8, früher die anderen.
  it.each([
    ["CN", "Jörg Müller", "utf8only"],
    ["CN", "Łukasz Żak 山田", "utf8only"],
    ["O", "Bäckerei Groß", "utf8only"],
    ["CN", "Jörg Müller", "MASK:0x0800"], // BMPString
    ["CN", "Jörg Müller", "MASK:0x0004"], // TeletexString
  ] as const)("is read and shown as it is: %s %s, %s", async (field, name, mask) => {
    const signed = await signedBy(makeNamed(field, name, mask));
    expect(signed.name).toBe(name);
    expect(await nameInPdf(signed.pdf)).toBe(name);
    expect(checkSignatures(signed.pdf)).toMatchObject([{ signer: name, issuer: name, intact: true }]);
  });
});
