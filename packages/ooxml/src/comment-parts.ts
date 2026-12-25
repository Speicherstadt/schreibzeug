import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { fillControlsBeforeComments } from "./empty-controls";
import { XML_HEADER } from "./zip";

/*
 * Kommentare in einer .docx von x2t so, dass LibreOffice (24.2 geprüft) die Datei öffnet. x2t schreibt
 * Kommentare auf Text in Kopf- und Fußzeilen und in Noten mit ihren Marken in diesen Teil, die Kommentare
 * selbst nach word/comments.xml, aber keine Beziehung vom einen zum anderen (#441). Und nach einem leeren
 * Inhaltssteuerelement braucht eine Marke Text vor sich (empty-controls.ts).
 */

/** Teile, in denen eine Kommentarmarke stehen kann. */
const COMMENTED_PART = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
const DOCUMENT = "word/document.xml";
/** Was dafür zu lesen ist: diese Teile und ihre Beziehungen. */
const READ = /^word\/(?:_rels\/)?(?:document|header|footer|footnotes|endnotes)\d*\.xml(?:\.rels)?$/;
const COMMENTS_PART = "word/comments.xml";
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

const hasComments = (docx: Uint8Array): boolean =>
  COMMENTS_PART in unzipSync(docx, { filter: ({ name }) => name === COMMENTS_PART });

/** Der Teil und seine Beziehungen, soweit sie sich ändern, als neue Einträge der .docx. */
const repaired = (part: string, xml: string, relationships: string): [string, string][] => {
  const filled = fillControlsBeforeComments(xml);
  const isRelated = part === DOCUMENT || relationships.includes(`Type="${COMMENTS}"`);
  return [
    ...(filled === xml ? [] : [[part, filled] satisfies [string, string]]),
    ...(isRelated ? [] : [[relationshipsOf(part), withComments(relationships)] satisfies [string, string]]),
  ];
};

/** Die .docx, die LibreOffice trotz ihrer Kommentare öffnet; dieselben Bytes, wenn nichts zu ändern ist. */
export const repairComments = (docx: Uint8Array): Uint8Array => {
  try {
    if (!hasComments(docx)) return docx;
    const inside = unzipSync(docx, { filter: ({ name }) => READ.test(name) });
    const textOf = (name: string) => (inside[name] ? strFromU8(inside[name]) : undefined);
    const changes = Object.keys(inside).flatMap((part) => {
      const xml = COMMENTED_PART.test(part) ? textOf(part) : undefined;
      if (!xml?.includes("<w:commentReference")) return [];
      return repaired(part, xml, textOf(relationshipsOf(part)) ?? NO_RELATIONSHIPS);
    });
    if (changes.length === 0) return docx;
    const changed = Object.fromEntries(changes.map(([name, xml]) => [name, strToU8(xml)]));
    return zipSync({ ...packable(docx), ...changed });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .docx could not be made readable for other programs.", error);
    return docx;
  }
};
