import { edited } from "./comment-marks";
import { repeatedPageStyles } from "./odt-page-styles";
import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";
import { withPreparedParts } from "./prepared";

/*
 * x2t schreibt Anfang und Ende eines Kommentars erst, wenn danach Text kommt, und dann mitten in das offene
 * Textstück statt davor (core v9.3.2, OdfFile/Reader/Converter/docx_conversion_context.cpp, add_element_to_run).
 * Dort geht die Marke verloren, und die Engine speichert den Kommentar nicht mehr (#577). LibreOffice schreibt Text
 * und Kommentar in ein Stück, es trifft also fast jeden.
 */

const CONTENT = "content.xml";
const STYLES = "styles.xml";
/** Teile mit Kommentaren: der Text mit Noten und Textfeldern, dazu Kopf- und Fußzeilen. */
const PARTS = [CONTENT, STYLES];
const TAG = new RegExp(`<(/?)([^\\s<>/"'=!?]+)(${ATTRIBUTES})>`, "g");
const END = new RegExp(`<office:annotation-end(?=[\\s/>])(${ATTRIBUTES})>`, "g");
/** Was Text neben dem übrigen trägt. */
const SHAPES = new Set(
  "frame g custom-shape rect circle ellipse line path polygon polyline regular-polygon connector caption measure"
    .split(" ")
    .map((name) => `draw:${name}`),
);
/** XML-Kommentare, CDATA und Dokumenttyp: Darin stünden Tags, die keine sind; Textprogramme schreiben es nicht. */
const OPAQUE = /<!/;
/** Beendet das offene Textstück und bringt x2t dazu, die Marken davor zu schreiben, auch am Ende des Absatzes. */
const FLUSH = "<text:span></text:span>";
/** Mehr Zeichen und Marken hat kein echter Text; sie kosten Zeit und Speicher im Hauptthread. */
const MAX_LENGTH = 32 * 1024 * 1024;
const MAX_MARKS = 200_000;
/** So viele offene Textstücke beginnen je Marke höchstens neu, und so lang sind ihre Tags zusammen. */
const MAX_SPANS = 8;
const MAX_REOPENED = 500;

const nameOf = attribute("office:name");
const pageStyleName = attribute("style:name");

/** So steht ein offenes Element in `open`; ein Textstück steht dort mit seinem Tag. */
const OTHER = "";
const LEFT_ALONE = "!";
const isSpan = (entry: string) => entry.length > 1;

/**
 * Steht die Marke in einem Textstück mit Zeichenvorlage, gäbe x2t sie nur dem Text davor (paragraph_elements.cpp,
 * span::docx_convert). Es endet deshalb an der Marke und beginnt dahinter neu.
 */
const flushIn = (open: readonly string[]): string => {
  const near = open.slice(-MAX_SPANS);
  const tags = near.slice(near.findLastIndex((entry) => !isSpan(entry)) + 1);
  const reopened = tags.join("");
  return tags.length === 0 || reopened.length > MAX_REOPENED
    ? FLUSH
    : "</text:span>".repeat(tags.length) + reopened;
};

const namesWithEnd = (xml: string): Set<string | undefined> => {
  const names = new Set<string | undefined>();
  for (const [, attributes = ""] of xml.matchAll(END)) names.add(unquoted(nameOf(attributes)));
  return names;
};

/**
 * Der Teil einer .odt, in dem jeder Kommentar ein Ende hat und x2t beide Marken an ihrer Stelle liest. `part` steht
 * in den neuen Namen: x2t führt sie für alle Teile zusammen.
 *
 * In Formen und in den Seitenvorlagen `repeated` bleiben Kommentare, wie sie sind: Mit Marken stürzt die Engine ab,
 * sobald jemand dort oder daneben tippt (sdkjs, word/Editor/Comments.js, ParaComment.SaveRecalculateObject). Sie
 * legt den Inhalt mehrfach an, aber nur einen Kommentar. Das gilt auch für eine .docx.
 */
export const withReadableMarks = (
  xml: string,
  part: string,
  repeated: ReadonlySet<string> = new Set(),
): string => {
  if (OPAQUE.test(xml)) return xml;
  const ended = namesWithEnd(xml);
  const edits: { at: number; text: string }[] = [];
  const open: string[] = [];
  const leftAlone: string[] = [];
  // Das Ende, das dem Kommentar fehlt, dessen Text gerade kommt; ohne markierten Text schreibt LibreOffice keins.
  const missing: string[] = [];
  const isLeftAlone = (name: string, attributes: string) =>
    SHAPES.has(name) ||
    (name === "style:master-page" && repeated.has(unquoted(pageStyleName(attributes)) ?? ""));

  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of xml.matchAll(TAG)) {
    const after = index + tag.length;
    const isWhole = attributes.endsWith("/");
    if (closing && open.pop() === LEFT_ALONE) leftAlone.pop();
    if (!closing && !isWhole) {
      const entry = isLeftAlone(name, attributes) ? LEFT_ALONE : name === "text:span" ? tag : OTHER;
      open.push(entry);
      if (entry === LEFT_ALONE) leftAlone.push(name);
    }
    if (leftAlone.length > 0) continue;
    if (name === "office:annotation-end") {
      if (closing || isWhole) edits.push({ at: after, text: flushIn(open) });
    } else if (name === "office:annotation" && closing) {
      edits.push({ at: after, text: (missing.pop() ?? "") + flushIn(open) });
    } else if (name === "office:annotation" && !isWhole) {
      const ownName = nameOf(attributes);
      if (ownName !== undefined && ended.has(unquoted(ownName))) continue;
      const newName = `"${part}_${index}"`;
      missing.push(`<office:annotation-end office:name=${ownName ?? newName}/>`);
      if (ownName === undefined)
        edits.push({ at: index + "<office:annotation".length, text: ` office:name=${newName}` });
    }
    if (edits.length > MAX_MARKS) return xml;
  }
  return edited(xml, edits);
};

/** Die .odt so, dass die Engine jeden Kommentar behält; dieselben Bytes, wenn sie keine hat. */
export const prepareOdtComments = (odt: Uint8Array): Uint8Array =>
  withPreparedParts(
    odt,
    (name) => PARTS.includes(name),
    (xml, name, textOf) => {
      if (!xml.includes("<office:annotation")) return xml;
      // Auch für die Kopfzeilen wird der Text gelesen.
      if (Math.max(xml.length, textOf(CONTENT).length) > MAX_LENGTH) return xml;
      return withReadableMarks(
        xml,
        name,
        name === STYLES ? repeatedPageStyles(textOf(CONTENT), xml) : undefined,
      );
    },
  );
