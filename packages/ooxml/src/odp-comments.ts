import { strFromU8 } from "fflate";
import { edited } from "./comment-marks";
import { HUGE_TAG } from "./odt-sections";
import { ATTRIBUTES } from "./odt-tags";
import { withPreparedParts } from "./prepared";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/*
 * Kommentare auf den Folien einer .odp (#593). x2t (core v9.3.2) verliert sie auf dem Weg hin und zurück:
 *
 * - Es liest nur `officeooo:annotation`, wie LibreOffice schreibt, und schreibt selbst `office:annotation`
 *   (OdfFile/Reader/Format/office_annotation.cpp).
 * - Beim Lesen gehen Absätze ohne Umbruch ineinander über, und der Text kommt unmaskiert in das XML der .pptx
 *   dazwischen: Nach einem `&` oder `<` fehlen sein Rest und alle weiteren Kommentare der Folie.
 * - Beim Lesen zählt es die Stelle in Achtelpunkt, beim Schreiben in Zehntelpunkt (OdfFile/Writer/Converter/
 *   PptxConverter.cpp): Jedes Speichern rückte den Kommentar auf vier Fünftel.
 * - Einer auf der Notizseite landet auf der nächsten Folie.
 *
 * Deshalb bekommt es beim Öffnen eine Kopie, die es lesen kann, und was es schreibt, wird wie von LibreOffice.
 */

const CONTENT = "content.xml";
const TAG_NAME = "officeooo:annotation";
const NAMESPACE = ' xmlns:officeooo="http://openoffice.org/2009/office"';
/** Darin stünden Tags, die keine sind; Office-Programme schreiben es nicht. */
const OPAQUE = /<!|<\?(?!xml\s)/;
const TAG = new RegExp(`<(/?)([^\\s<>/!?"'=]+)(${ATTRIBUTES})>`, "g");
const ANNOTATION = /^office(?:ooo)?:annotation$/;

/**
 * Ein Kommentar, wie x2t ihn schreibt: Alle seine Versionen bis heute rechnen die Stelle so um. Endet nie hinter dem
 * Anfang des nächsten, sonst suchte jeder ohne Ende bis zum Schluss der Datei.
 */
const WRITTEN_BY_X2T =
  /<office:annotation svg:y="(-?[\d.]+)pt" svg:x="(-?[\d.]+)pt" office:name="comment_\d+">((?:(?!<office:annotation[\s>])[\s\S])*?)<\/office:annotation>/g;

/** Die Stelle in Zehntelpunkt, die eigentlich Achtelpunkt sind. */
const inPoints = (tenths: string) => Math.round(Number(tenths) * 10) / 8;

/** Die Kommentare von x2t so, wie LibreOffice sie schreibt: am richtigen Platz und mit ihren Umbrüchen. */
const asLibreOffice = (content: string): string =>
  content.replace(
    WRITTEN_BY_X2T,
    (_, y: string, x: string, inner: string) =>
      `<${TAG_NAME}${NAMESPACE} svg:x="${inPoints(x)}pt" svg:y="${inPoints(y)}pt">${inner
        .replace(/\r\n?|\n/g, "<text:line-break/>")
        .replaceAll("\t", "<text:tab/>")}</${TAG_NAME}>`,
  );

const PARAGRAPH = /^text:[ph]$/;
/** Was für ein Zeichen steht, das im XML sonst keins wäre. */
const SPACE = /^text:(?:s|tab|line-break)$/;
/** Autor und Datum maskiert x2t. */
const META = new RegExp(`<dc:(creator|date)(?=[\\s>])${ATTRIBUTES}>[^<]*</dc:\\1>`, "g");

/**
 * Der Text, damit er in der .pptx dazwischen richtig ankommt: x2t löst eine Maskierung auf und schreibt keine neue.
 * Zeichen jenseits von U+FFFF schneidet es beim Lesen ab, als Zahl kommen sie durch.
 */
const masked = (text: string) =>
  text
    .replace(/[\t\r\n ]+/g, " ")
    .replaceAll("&", "&amp;")
    .replace(/[\u{10000}-\u{10ffff}]/gu, (character) => `&amp;#${character.codePointAt(0)};`);

/** Der Text eines Kommentars in einem Absatz, die Absätze durch Umbrüche getrennt. */
const inOneParagraph = (inner: string): string => {
  const pieces: string[] = [];
  const open: string[] = [];
  const state = { paragraphs: 0, end: 0 };
  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of inner.matchAll(TAG)) {
    if (open.length > 0) pieces.push(masked(inner.slice(state.end, index)));
    state.end = index + tag.length;
    if (SPACE.test(name) && !closing && open.length > 0)
      pieces.push(`<${name}${attributes.replace(/\/$/, "")}/>`);
    if (!PARAGRAPH.test(name)) continue;
    if (closing) open.pop();
    else {
      if (state.paragraphs > 0) pieces.push("<text:line-break/>");
      state.paragraphs += 1;
      if (!attributes.endsWith("/")) open.push(name);
    }
  }
  return `<text:p>${pieces.join("")}</text:p>`;
};

type Edit = { at: number; skip: number; text: string };
type Comment = { from: number; attributes: string; start: number };

const readable = (content: string, { attributes, start }: Comment, end: number): string => {
  const inner = content.slice(start, end);
  // Ein Leerzeichen genügt: Mit `\s+` suchte es bei vielen von jedem aus noch einmal bis zum Ende.
  const kept = attributes.replace(/\sxmlns:officeooo\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
  const meta = [...inner.matchAll(META)].map(([xml]) => xml).join("");
  return `<${TAG_NAME}${NAMESPACE}${kept}>${meta}${inOneParagraph(inner)}</${TAG_NAME}>`;
};

/** Die Kommentare direkt auf einer Folie oder ihrer Notizseite, x2t lesbar; anderswo bleiben sie, wie sie sind. */
const withReadableComments = (content: string): string => {
  const edits: Edit[] = [];
  const open: string[] = [];
  // Der Kommentar, in dem wir gerade sind, und die der Notizseite, die auf ihre Folie kommen.
  const current: Comment[] = [];
  const noted: string[] = [];
  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of content.matchAll(TAG)) {
    const after = index + tag.length;
    if (closing) {
      // Falsch verschachtelt ist es kein XML; dann sagt x2t, was damit ist.
      if (open.pop() !== name) return content;
      const comment = current[0];
      if (comment && ANNOTATION.test(name)) {
        const text = readable(content, comment, index);
        const isNote = open.at(-1) === "presentation:notes";
        if (isNote) noted.push(text);
        edits.push({ at: comment.from, skip: after - comment.from, text: isNote ? "" : text });
        current.pop();
      } else if (name === "presentation:notes")
        edits.push({ at: after, skip: 0, text: noted.splice(0).join("") });
    } else if (!attributes.endsWith("/")) {
      const isOnSlide = open.at(-1) === "draw:page" || open.at(-1) === "presentation:notes";
      if (ANNOTATION.test(name) && current.length > 0) return content;
      if (ANNOTATION.test(name) && isOnSlide) current.push({ from: index, attributes, start: after });
      open.push(name);
    }
  }
  return edited(content, edits);
};

/**
 * Die .odp für den Editor: x2t liest alle Kommentare mit ihrem ganzen Text und auf ihrer Folie. Auch die, die
 * Schreibzeug früher gespeichert hat; ihre Stelle ist an der Schreibweise von x2t sicher zu erkennen. Dieselben Bytes,
 * wenn sie keine hat.
 */
export const prepareOdp = (odp: Uint8Array): Uint8Array =>
  withPreparedParts(
    odp,
    (name) => name === CONTENT,
    (content) =>
      !/<office(?:ooo)?:annotation[\s>]/.test(content) || OPAQUE.test(content) || HUGE_TAG.test(content)
        ? content
        : withReadableComments(asLibreOffice(content)),
  );

/** Die .odp aus x2t mit den Kommentaren an ihrem Platz; dieselben Bytes, wenn sie keine hat. */
export const repairOdpComments = (odp: Uint8Array): Uint8Array => {
  try {
    const content = strFromU8(boundedUnzip(odp, (name) => name === CONTENT)[CONTENT] ?? new Uint8Array());
    const repaired = asLibreOffice(content);
    return repaired === content ? odp : withParts(odp, { [CONTENT]: repaired });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .odp could not be put in their place.", error);
    return odp;
  }
};
