import forge from "node-forge";

const VALID = { notBefore: new Date("2026-01-01T00:00:00Z"), notAfter: new Date("2036-01-01T00:00:00Z") };

/** A self-signed certificate with its RSA key. 2048 bits, as certificates for signing are. */
const selfSigned = (commonName: string, validity: typeof VALID, extensions: object[] = []) => {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = keys.publicKey;
  certificate.serialNumber = "01";
  certificate.validity.notBefore = validity.notBefore;
  certificate.validity.notAfter = validity.notAfter;
  const subject = [
    { name: "commonName", value: commonName },
    { name: "organizationName", value: "Schreibzeug Test" },
    { name: "countryName", value: "DE" },
  ];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  if (extensions.length > 0) certificate.setExtensions(extensions);
  certificate.sign(keys.privateKey, forge.md.sha256.create());
  return { key: keys.privateKey, certificate };
};

/** One as a PKCS#12 file, made for the tests: the kind of .p12 someone exports from their certificate store. */
export const makeP12 = (commonName: string, password: string, validity = VALID): Uint8Array => {
  const { key, certificate } = selfSigned(commonName, validity);
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [certificate], password, { algorithm: "aes256" });
  return Uint8Array.from(forge.asn1.toDer(p12).getBytes(), (char) => char.charCodeAt(0));
};

/** One for a TLS server of the tests that answers at `host`, as PEM. */
export const makeTlsPair = (host: string) => {
  const { key, certificate } = selfSigned(host, VALID, [
    { name: "basicConstraints", cA: true },
    { name: "subjectAltName", altNames: [{ type: 2, value: host }] },
  ]);
  return { key: forge.pki.privateKeyToPem(key), cert: forge.pki.certificateToPem(certificate) };
};
