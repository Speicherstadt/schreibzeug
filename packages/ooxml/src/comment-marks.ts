import { strFromU8 } from "fflate";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/*
 * Die Engine behält einen Kommentar nur, wenn seine Marken in Absätzen stehen. Erlaubt sind sie auch dazwischen
 * (ISO/IEC 29500-1, EG_RangeMarkupElements). Dort liest x2t sie noch, die Engine lässt sie aber weg: Der
 * Kommentar steht ohne Textstelle in der Spalte und fehlt nach dem nächsten Speichern (#557).
 */

/** Teile, in denen eine Kommentarmarke stehen kann. */
const PART = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
/** Absätze, was Absätze enthält, und die Marken. Steuerelemente gibt es in Absätzen und um sie herum. */
const TAG =
  /<(\/?)w:(p|pPr|body|hdr|ftr|footnote|endnote|txbxContent|tbl|tr|tc|commentRangeStart|commentRangeEnd)(?=[\s/>])[^>]*?(\/?)>/g;
/** Was seine Absätze für sich hat. */
const STORY = /^(?:body|hdr|ftr|footnote|endnote|txbxContent)$/;
const idOf = (tag: string) => / w:id="([^"]*)"/.exec(tag)?.[1];

type Mark = { from: number; tag: string };
type Move = Mark & { to: number };

/** Ob der Absatz, dessen Inhalt hier beginnt, Eigenschaften hat; die müssen vorn bleiben. */
const hasProperties = (xml: string, content: number) =>
  /^\s*<w:pPr[\s/>]/.test(xml.slice(content, content + 100));

/**
 * Wohin die Marken zwischen Absätzen kommen: ein Anfang in den nächsten Absatz, ein Ende in den vorigen, der
 * markierte Text bleibt so derselbe. Liegt kein Absatz zwischen beiden, kommen sie zusammen in den nächsten.
 * Leere Absätze ohne Inhalt (`<w:p/>`) zählen nicht.
 */
const movesIn = (xml: string): Move[] => {
  const open: string[] = [];
  const moves: Move[] = [];
  /** Marken, die auf den nächsten Absatz warten. */
  const waiting: Mark[] = [];
  /** Wo die bisherigen Absätze enden. */
  const ends: number[] = [];
  const settle = (to: number | undefined) => {
    if (to !== undefined) for (const mark of waiting.splice(0)) moves.push({ ...mark, to });
  };
  const place = (mark: Mark, isStart: boolean) => {
    const end = ends.at(-1);
    const isAfterStart = waiting.some(({ tag }) => idOf(tag) === idOf(mark.tag));
    if (isStart || isAfterStart || end === undefined) waiting.push(mark);
    else moves.push({ ...mark, to: end });
  };
  const close = (name: string, index: number, after: number) => {
    if (name === "p") ends.push(index);
    if (name === "pPr" && open.at(-1) === "p") settle(after);
    if (STORY.test(name)) {
      // Was bis hier keinen Absatz fand, bleibt in dieser Fußnote, Kopfzeile oder diesem Textfeld.
      settle(ends.at(-1));
      ends.length = 0;
    }
  };
  for (const { 0: tag, 1: closing, 2: name = "", 3: isEmpty, index } of xml.matchAll(TAG)) {
    const after = index + tag.length;
    if (name.startsWith("commentRange")) {
      if (open.at(-1) !== "p") place({ from: index, tag }, name === "commentRangeStart");
    } else if (closing) {
      open.pop();
      close(name, index, after);
    } else if (isEmpty) {
      if (name === "pPr") close(name, index, after);
    } else {
      open.push(name);
      if (name === "p" && !hasProperties(xml, after)) settle(after);
    }
  }
  return moves;
};

/** Der Teil einer .docx, in dem jede Kommentarmarke in einem Absatz steht. */
export const withMarksInParagraphs = (xml: string): string => {
  const moves = movesIn(xml);
  if (moves.length === 0) return xml;
  const edits = moves
    .flatMap(({ from, to, tag }) => [
      { at: from, skip: tag.length, text: "" },
      { at: to, skip: 0, text: tag },
    ])
    .sort((a, b) => a.at - b.at);
  const parts = edits.map(({ at, text }, index) => {
    const before = edits[index - 1];
    return xml.slice(before ? before.at + before.skip : 0, at) + text;
  });
  const last = edits.at(-1);
  return parts.join("") + xml.slice(last ? last.at + last.skip : 0);
};

/** Die .docx so, dass die Engine jeden Kommentar behält; dieselben Bytes, wenn nichts zu ändern ist. */
export const prepareComments = (docx: Uint8Array): Uint8Array => {
  try {
    const parts = Object.entries(boundedUnzip(docx, (name) => PART.test(name))).map(
      ([name, bytes]) => [name, strFromU8(bytes)] as const,
    );
    const changed = parts.flatMap(([name, xml]) => {
      const placed = xml.includes("<w:commentRange") ? withMarksInParagraphs(xml) : xml;
      return placed === xml ? [] : [[name, placed]];
    });
    if (changed.length === 0) return docx;
    // Die Datei kann von Fremden kommen: Ausgepackt darf sie nicht zu groß sein.
    boundedUnzip(docx);
    return withParts(docx, Object.fromEntries(changed));
  } catch (error) {
    // Lieber ohne den Kommentar geöffnet als gar nicht.
    console.warn("Comments in the .docx could not be prepared for the editor.", error);
    return docx;
  }
};
