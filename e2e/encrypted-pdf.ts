import { createHash } from "node:crypto";

/**
 * Ein verschlüsseltes PDF, nach dem Standardverfahren mit RC4 und 128 Bit (ISO 32000-1, 7.6.3, /V 2 und /R 3). pdf-lib schreibt keine.
 */

const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const md5 = (...parts: Uint8Array[]) =>
  new Uint8Array(parts.reduce((hash, part) => hash.update(part), createHash("md5")).digest());
const times = (count: number, step: (value: Uint8Array, round: number) => Uint8Array, start: Uint8Array) =>
  Array.from({ length: count }, (_, round) => round).reduce(step, start);

const rc4 = (key: Uint8Array, data: Uint8Array): Uint8Array => {
  const state = Uint8Array.from({ length: 256 }, (_, index) => index);
  const at = (index: number) => state[index & 255] ?? 0;
  let j = 0;
  const swap = (i: number) => {
    const old = at(i);
    state[i & 255] = at(j);
    state[j] = old;
  };
  for (let i = 0; i < 256; i++) {
    j = (j + at(i) + (key[i % key.length] ?? 0)) & 255;
    swap(i);
  }
  j = 0;
  return data.map((byte, index) => {
    j = (j + at(index + 1)) & 255;
    swap(index + 1);
    return byte ^ at(at(index + 1) + at(j));
  });
};

/** Füllt ein Passwort auf 32 Zeichen auf; das leere ist genau das (Algorithmus 2, Schritt a). */
const PADDING = Uint8Array.from(
  Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex"),
);
const PERMISSIONS = -44;

/** Alle Zeichen als \ooo in Klammern, wie manche Programme jede Zeichenkette schreiben. */
const literal = (data: Uint8Array) =>
  `(${Array.from(data, (byte) => `\\${byte.toString(8).padStart(3, "0")}`).join("")})`;

/**
 * Eine Seite mit einer Notiz; Titel, Verfasser und Text sind PDFDocEncoding, auch die Kennung steht in Klammern.
 * Ohne `password` öffnet es sich ohne (nur das Passwort zum Ändern ist gesetzt).
 */
export const encryptedPdf = ({
  title,
  author,
  text,
  password = "",
}: {
  title: string;
  author: string;
  text: string;
  password?: string;
}) => {
  const padded = Uint8Array.of(...bytes(password), ...PADDING).subarray(0, 32);
  const id = bytes("\xe4\x01\x02abcdefgh\xf0\xf1\xf2\xf3\x7f");
  const ownerKey = times(51, (value) => md5(value), padded);
  const owner = times(
    20,
    (value, round) =>
      rc4(
        ownerKey.map((byte) => byte ^ round),
        value,
      ),
    padded,
  );
  const permissions = new Uint8Array(Int32Array.of(PERMISSIONS).buffer);
  const key = times(50, (value) => md5(value), md5(padded, owner, permissions, id));
  const user = times(
    20,
    (value, round) =>
      rc4(
        key.map((byte) => byte ^ round),
        value,
      ),
    md5(PADDING, id),
  );
  const encrypt = (object: number, value: string) =>
    rc4(md5(key, Uint8Array.of(object, 0, 0, 0, 0)), bytes(value));
  const content = String.fromCharCode(...encrypt(6, " "));
  const objects = [
    "<</Type/Catalog/Pages 3 0 R>>",
    `<</Title ${literal(encrypt(2, title))}>>`,
    "<</Type/Pages/Kids[4 0 R]/Count 1>>",
    "<</Type/Page/Parent 3 0 R/MediaBox[0 0 595 842]/Resources<<>>/Contents 6 0 R/Annots[7 0 R]>>",
    `<</Filter/Standard/V 2/R 3/Length 128/P ${PERMISSIONS}/O ${literal(owner)}/U ${literal(Uint8Array.of(...user, ...new Uint8Array(16)))}>>`,
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    `<</Type/Annot/Subtype/Text/Rect[50 700 70 720]/T ${literal(encrypt(7, author))}/Contents ${literal(encrypt(7, text))}>>`,
  ].map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`);
  const header = "%PDF-1.7\n";
  const offsets = objects.map((_, index) => header.length + objects.slice(0, index).join("").length);
  const body = header + objects.join("");
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const trailer = `<</Size 8/Root 1 0 R/Info 2 0 R/Encrypt 5 0 R/ID[${literal(id)}${literal(id)}]>>`;
  return bytes(
    `${body}xref\n0 8\n0000000000 65535 f \n${table}trailer\n${trailer}\nstartxref\n${body.length}\n%%EOF\n`,
  );
};
