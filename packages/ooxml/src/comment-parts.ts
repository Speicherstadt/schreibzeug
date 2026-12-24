import { strFromU8, strToU8, zipSync } from "fflate";
import { boundedUnzip } from "./unzip";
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

/** Die .docx, in der jeder Teil mit Kommentarmarken word/comments.xml findet; sonst dieselben Bytes. */
export const relateComments = (docx: Uint8Array): Uint8Array => {
  try {
    const inside = boundedUnzip(docx, (name) => READ.test(name));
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
      .filter(({ xml }) => !xml.includes(`"${COMMENTS}"`))
      .map(({ name, xml }) => [
        name,
        strToU8(
          xml.replace(
            "</Relationships>",
            `<Relationship Id="rIdComments" Type="${COMMENTS}" Target="comments.xml"/></Relationships>`,
          ),
        ),
      ]);
    if (added.length === 0 || !inside["word/comments.xml"]) return docx;
    return zipSync({ ...boundedUnzip(docx), ...Object.fromEntries(added) });
  } catch {
    return docx;
  }
};
