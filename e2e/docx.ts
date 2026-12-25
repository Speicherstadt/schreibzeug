import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/** One part of a .docx, as text. */
export const partXml = (docx: Uint8Array, name: string): string => {
  const part = unzipSync(docx, { filter: (file) => file.name === name })[name];
  if (!part) throw new Error(`${name} is missing`);
  return strFromU8(part);
};

/** The main document part of a .docx. */
export const documentXml = (docx: Uint8Array): string => partXml(docx, "word/document.xml");

/** The text of every paragraph, with runs joined, so split runs still compare as one text. */
export const paragraphTexts = (xml: string): string[] =>
  [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
    .map(([paragraph]) =>
      [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(([, text]) => text).join(""),
    )
    .filter((text) => text.length > 0);

/** The run properties of the runs that carry the given text. */
export const runPropertiesOf = (xml: string, text: string): string[] =>
  [...xml.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)]
    .map(([run]) => run)
    .filter((run) => run.includes(text))
    .map((run) => run.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? "");

/** The paragraph that carries the given text. */
export const paragraphWith = (xml: string, text: string): string => {
  const paragraph = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
    .map(([p]) => p)
    .find((p) => p.includes(text));
  if (!paragraph) throw new Error(`No paragraph with "${text}"`);
  return paragraph;
};

/** The name (`w:name`) of the paragraph style of the paragraph with the given text, from styles.xml. */
export const styleNameOf = (docx: Uint8Array, text: string): string | null => {
  const styleId = paragraphWith(documentXml(docx), text).match(/<w:pStyle w:val="([^"]+)"/)?.[1];
  if (!styleId) return null;
  const style = partXml(docx, "word/styles.xml").match(
    new RegExp(`<w:style [^>]*w:styleId="${styleId}"[^>]*>[\\s\\S]*?<w:name w:val="([^"]+)"`),
  );
  return style?.[1] ?? null;
};

const OBJECT_PART = "word/embeddings/oleObject1.bin";

/** Die .docx mit einem eingebetteten Objekt (einer Datei „im“ Dokument) und dessen Vorschaubild am Ende. */
export const withEmbeddedObject = (docx: Uint8Array, object: Uint8Array, preview: Uint8Array): Uint8Array => {
  const parts = unzipSync(docx);
  const relations = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const insert = (name: string, before: string, xml: string) => {
    const part = partXml(docx, name);
    if (!part.includes(before)) throw new Error(`${name} has no ${before}`);
    return { [name]: strToU8(part.replace(before, `${xml}${before}`)) };
  };
  const paragraph =
    `<w:p><w:r><w:object xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="${relations}">` +
    '<v:shape id="object1" type="#_x0000_t75" style="width:90pt;height:45pt" o:ole=""><v:imagedata r:id="rIdPreview"/></v:shape>' +
    '<o:OLEObject Type="Embed" ProgID="Package" ShapeID="object1" DrawAspect="Content" ObjectID="_1" r:id="rIdObject"/>' +
    "</w:object></w:r></w:p>";
  return zipSync({
    ...parts,
    ...insert("word/document.xml", "</w:body>", paragraph),
    ...insert(
      "word/_rels/document.xml.rels",
      "</Relationships>",
      `<Relationship Id="rIdObject" Type="${relations}/oleObject" Target="embeddings/oleObject1.bin"/>` +
        `<Relationship Id="rIdPreview" Type="${relations}/image" Target="media/preview.png"/>`,
    ),
    ...insert(
      "[Content_Types].xml",
      "</Types>",
      '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>' +
        '<Default Extension="png" ContentType="image/png"/>',
    ),
    [OBJECT_PART]: object,
    "word/media/preview.png": preview,
  });
};

/** Die Bytes des eingebetteten Objekts einer .docx mit einem solchen. */
export const embeddedObject = (docx: Uint8Array): Uint8Array | undefined => unzipSync(docx)[OBJECT_PART];
