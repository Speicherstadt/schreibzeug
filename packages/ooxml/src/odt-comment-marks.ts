import { withPreparedParts } from "./prepared";

/*
 * x2t schreibt Anfang und Ende eines Kommentars erst, wenn danach Text kommt, und dann mitten in das offene
 * Textstück statt davor (core, OdfFile/Reader/Converter/docx_conversion_context.cpp, add_element_to_run). Dort
 * geht die Marke verloren, und die Engine speichert den Kommentar nicht mehr (#577). LibreOffice schreibt Text und
 * Kommentar in ein Stück, es trifft also fast jeden.
 */

/** Teile mit Kommentaren: der Text mit Noten und Textfeldern, dazu Kopf- und Fußzeilen. */
const PARTS = ["content.xml", "styles.xml"];
/** Attribute dürfen `>` enthalten, `<` aber nie: So endet die Suche immer am nächsten Tag. */
const ATTRIBUTES = `(?:[^<>"']|"[^<"]*"|'[^<']*')*`;
/**
 * Was Text neben dem übrigen trägt. Kommentare darin bleiben, wie sie sind: Mit Marken stürzt die Engine ab,
 * sobald jemand im Absatz mit dem Textfeld tippt (sdkjs, ParaComment.SaveRecalculateObject), auch in einer .docx.
 */
const SHAPES =
  "frame|g|custom-shape|rect|circle|ellipse|line|path|polygon|polyline|regular-polygon|connector|caption|measure";
/** Anfang und Ende eines Kommentars; der Anfang ist ein Element mit dem Text darin. Dazu Rahmen und Formen. */
const MARK = new RegExp(`<(/?)(?:office:annotation(-end)?|draw:(${SHAPES}))(?=[\\s/>])(${ATTRIBUTES})>`, "g");
/** XML-Kommentare, CDATA und Dokumenttyp: Darin stünden Tags, die keine sind; Textprogramme schreiben es nicht. */
const OPAQUE = /<!/;
/** Beendet das offene Textstück und bringt x2t dazu, die Marken davor zu schreiben, auch am Ende des Absatzes. */
const FLUSH = "<text:span></text:span>";

/** Der Name mit seinen Anführungszeichen. */
const nameOf = (attributes: string): string | undefined =>
  /\soffice:name\s*=\s*("[^"]*"|'[^']*')/.exec(attributes)?.[1];
const unquoted = (name: string | undefined) => name?.slice(1, -1);

/**
 * Der Teil einer .odt, in dem jeder Kommentar ein Ende hat und x2t beide Marken an ihrer Stelle liest. `part` steht
 * in den neuen Namen: x2t führt sie für alle Teile zusammen.
 */
export const withReadableMarks = (xml: string, part: string): string => {
  if (OPAQUE.test(xml)) return xml;
  const ended = new Set(
    [...xml.matchAll(MARK)].flatMap(([, , end, , attributes = ""]) =>
      end ? [unquoted(nameOf(attributes))] : [],
    ),
  );
  // Das Ende, das dem Kommentar fehlt, dessen Text gerade kommt; ohne markierten Text schreibt LibreOffice keins.
  const missing: string[] = [];
  const shapes: string[] = [];
  return xml.replace(
    MARK,
    (
      tag,
      closing: string,
      end: string | undefined,
      shape: string | undefined,
      attributes: string,
      at: number,
    ) => {
      if (shape && closing) shapes.pop();
      else if (shape && !attributes.endsWith("/")) shapes.push(shape);
      if (shape || shapes.length > 0) return tag;
      if (closing) return tag + (missing.pop() ?? "") + FLUSH;
      if (end) return tag + FLUSH;
      const name = nameOf(attributes);
      if (attributes.endsWith("/") || (name !== undefined && ended.has(unquoted(name)))) return tag;
      const newName = `"${part}_${at}"`;
      missing.push(`<office:annotation-end office:name=${name ?? newName}/>`);
      return name === undefined ? `<office:annotation office:name=${newName}${attributes}>` : tag;
    },
  );
};

/** Die .odt so, dass die Engine jeden Kommentar behält; dieselben Bytes, wenn sie keine hat. */
export const prepareOdtComments = (odt: Uint8Array): Uint8Array =>
  withPreparedParts(
    odt,
    (name) => PARTS.includes(name),
    (xml, name) => (xml.includes("<office:annotation") ? withReadableMarks(xml, name) : xml),
  );
