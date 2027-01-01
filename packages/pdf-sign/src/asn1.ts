import forge from "node-forge";

/** ASN.1 nach X.690 (DER), auf node-forge: was CMS und Zeitstempel zum Schreiben und Lesen brauchen. */

const { asn1 } = forge;

export type Asn1 = forge.asn1.Asn1;

export const sequence = (...values: Asn1[]): Asn1 =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, values);

export const toDer = (node: Asn1): string => asn1.toDer(node).getBytes();

/** Die Elemente in der Reihenfolge ihrer Kodierung, wie DER sie für SET OF verlangt (X.690 11.6). */
const inSetOrder = (values: Asn1[]): Asn1[] =>
  values
    .map((node) => ({ node, der: toDer(node) }))
    .sort((a, b) => (a.der < b.der ? -1 : a.der > b.der ? 1 : 0))
    .map(({ node }) => node);

export const setOf = (values: Asn1[]): Asn1 =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, inSetOrder(values));

/** Ein SET OF mit dem Tag [n] IMPLICIT. */
export const taggedSetOf = (tag: number, values: Asn1[]): Asn1 =>
  asn1.create(asn1.Class.CONTEXT_SPECIFIC, tag, true, inSetOrder(values));

/** [0] EXPLICIT um einen Wert. */
export const explicit = (value: Asn1): Asn1 => asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [value]);

const primitive = (type: forge.asn1.Type, value: string): Asn1 =>
  asn1.create(asn1.Class.UNIVERSAL, type, false, value);

export const objectId = (id: string): Asn1 => primitive(asn1.Type.OID, asn1.oidToDer(id).getBytes());
export const octets = (value: string): Asn1 => primitive(asn1.Type.OCTETSTRING, value);
/** Ein BIT STRING aus ganzen Bytes: davor steht, dass im letzten kein Bit frei ist (X.690 8.6.2). */
export const bits = (value: string): Asn1 => primitive(asn1.Type.BITSTRING, `\0${value}`);
/** Eine nicht negative ganze Zahl aus ihren Bytes, die höchstens sieben Bit im ersten haben dürfen. */
export const integer = (value: string): Asn1 => primitive(asn1.Type.INTEGER, value);
export const asn1Null = (): Asn1 => primitive(asn1.Type.NULL, "");
export const asn1True = (): Asn1 => primitive(asn1.Type.BOOLEAN, "\xff");

/** The children of a constructed ASN.1 node; a missing one is a structure this code cannot read. */
export const children = (node: Asn1 | undefined): Asn1[] => {
  if (!node || !Array.isArray(node.value)) throw new Error("Unexpected ASN.1 structure.");
  return node.value;
};
export const child = (node: Asn1 | undefined, index: number): Asn1 => {
  const found = children(node).at(index);
  if (!found) throw new Error("Unexpected ASN.1 structure.");
  return found;
};

/** The bytes of a primitive node, as a binary string. */
export const content = (node: Asn1): string => {
  if (typeof node.value !== "string") throw new Error("Unexpected ASN.1 structure.");
  return node.value;
};

export const readObjectId = (node: Asn1): string => asn1.derToOid(content(node));

export const isTagged = (node: Asn1, tag: number): boolean =>
  node.tagClass === asn1.Class.CONTEXT_SPECIFIC && node.type === tag;
