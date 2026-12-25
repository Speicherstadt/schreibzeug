import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { XML_HEADER } from "./zip";

/*
 * x2t schreibt Kommentare auf Text in Kopf- und Fußzeilen und in Noten mit ihren Marken in diesen Teil,
 * die Kommentare selbst nach word/comments.xml, aber keine Beziehung vom einen zum anderen. LibreOffice
 * (24.2 geprüft) öffnet dann die ganze Datei nicht (#441).
 */

const COMMENTED_PART = /^word\/(?:header\d*|footer\d*|footnotes|endnotes)\.xml$/;
/** Was dafür zu lesen ist: diese Teile, ihre Beziehungen und die Kommentare. */
const READ = /^word\/(?:comments\.xml|(?:_rels\/)?(?:header|footer|footnotes|endnotes)\d*\.xml(?:\.rels)?)$/;
const COMMENTS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
const NO_RELATIONSHIPS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

const relationshipsOf = (part: string) => part.replace(/^word\/(.*)$/, "word/_rels/$1.rels");

const withComments = (relationships: string): string =>
  relationships.replace(
    /(\/>|<\/Relationships>)\s*$/,
    (end) =>
      `${end.startsWith("/>") ? ">" : ""}<Relationship Id="rIdComments" Type="${COMMENTS}" Target="comments.xml"/></Relationships>`,
  );

/**
 * Alle Teile zum Packen. Was sich kaum packen ließ (Fotos), bleibt ungepackt, noch ein Versuch kostete
 * Sekunden; nicht nach dem Namen, denn ein Bild voller Nullen blähte die Datei auf das Tausendfache.
 */
const packable = (docx: Uint8Array): Zippable => {
  const dense = new Set<string>();
  const parts = unzipSync(docx, {
    filter: ({ name, size, originalSize }) => {
      if (size > originalSize * 0.9) dense.add(name);
      return true;
    },
  });
  return Object.fromEntries(
    Object.entries(parts).map(([name, bytes]) => [name, dense.has(name) ? [bytes, { level: 0 }] : bytes]),
  );
};

/** Die .docx, in der jeder Teil mit Kommentarmarken word/comments.xml findet; sonst dieselben Bytes. */
export const relateComments = (docx: Uint8Array): Uint8Array => {
  try {
    const inside = unzipSync(docx, { filter: ({ name }) => READ.test(name) });
    const added = Object.keys(inside)
      .filter(
        (part) =>
          COMMENTED_PART.test(part) &&
          strFromU8(inside[part] ?? new Uint8Array()).includes("<w:commentReference"),
      )
      .map((part) => {
        const name = relationshipsOf(part);
        const bytes = inside[name];
        return { name, xml: bytes ? strFromU8(bytes) : NO_RELATIONSHIPS };
      })
      .filter(({ xml }) => !xml.includes(`Type="${COMMENTS}"`))
      .map(({ name, xml }) => [name, strToU8(withComments(xml))]);
    if (added.length === 0 || !inside["word/comments.xml"]) return docx;
    return zipSync({ ...packable(docx), ...Object.fromEntries(added) });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments could not be related to their part of the .docx.", error);
    return docx;
  }
};
