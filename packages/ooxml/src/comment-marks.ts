import { strFromU8 } from "fflate";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/*
 * Die Engine behält einen Kommentar nur, wenn seine Marken in Absätzen stehen. Erlaubt sind sie auch dazwischen
 * (ISO/IEC 29500-1, EG_RangeMarkupElements). Dort liest x2t sie noch, die Engine aber nur im Inhalt eines Absatzes
 * (sdkjs word/Editor/Serialize2.js, ReadParagraphContent): Der Kommentar steht ohne Textstelle in der Spalte und
 * fehlt nach dem nächsten Speichern (#557). Ebenso, wenn Anfang oder Ende fehlen; LibreOffice schreibt für eine
 * Stelle ohne markierten Text nur den Verweis.
 */

/** Teile, in denen eine Kommentarmarke stehen kann; der Name des Hauptteils ist frei, üblich sind diese. */
const PART = /^word\/(?:document|header|footer|footnotes|endnotes)\d*\.xml$/;
/** Ein Tag, dessen Attribute `>` enthalten dürfen, `<` aber nie: So endet die Suche immer am nächsten Tag. */
const ATTRIBUTES = `(?:[^<>"']|"[^<"]*"|'[^<']*')*`;
/** Eine Marke darf ein eigenes Ende-Tag haben; es gehört zu ihr und wandert mit. */
const MARK_END = "(?:(?<!/>)\\s*</w:commentRange(?:Start|End)\\s*>)?";
/** Absätze, ihre Eigenschaften, was Absätze für sich hat, und die Marken. */
const TAG = new RegExp(
  `<(/?)w:(p|pPr|body|hdr|ftr|footnote|endnote|txbxContent|commentRangeStart|commentRangeEnd)(?=[\\s/>])(${ATTRIBUTES})>${MARK_END}`,
  "g",
);
/** XML-Kommentare, CDATA und Dokumenttyp: Darin stünden Tags, die keine sind; Textprogramme schreiben es nicht. */
const OPAQUE = /<!/;
/** Was seine Absätze für sich hat. */
const STORY = /^(?:body|hdr|ftr|footnote|endnote|txbxContent)$/;
const idOf = (tag: string) => /\sw:id\s*=\s*["']([^"']*)/.exec(tag)?.[1];
/** Ob die Marke ganz ist; eine mit Inhalt zöge ohne ihn um, und das XML wäre kaputt. */
const isWhole = (mark: string) => !mark.startsWith("</") && (mark.endsWith("/>") || mark.includes("</"));

/** Läufe, Marken und Verweise. */
const REFERENCE_TAG = new RegExp(
  `<w:(r|commentRangeStart|commentRangeEnd|commentReference)(?=[\\s/>])${ATTRIBUTES}>${MARK_END}`,
  "g",
);
type Insertion = { at: number; text: string };

/**
 * Was fehlt, damit jeder Kommentar mit Verweis einen Anfang und ein Ende hat. Steht ein Kommentar mehrfach da,
 * etwa aus einer Vorlage mit Schleife, zählt der erste Verweis: An zwei Paaren stürzt die Engine beim Tippen ab.
 * Fehlt eine der Marken, gilt der Kommentar der Stelle der anderen (ISO/IEC 29500-1, 17.13.4.3 und 17.13.4.4),
 * fehlen beide, der des Verweises (17.13.4.5).
 */
const missingMarks = (xml: string): Insertion[] => {
  const starts = new Map<string, number>();
  const ends = new Map<string, number>();
  const references = new Map<string, number>();
  const runs: number[] = [];
  for (const { 0: tag, 1: name, index } of xml.matchAll(REFERENCE_TAG)) {
    const id = idOf(tag);
    if (name === "r") runs.push(index);
    else if (id === undefined) continue;
    else if (name === "commentRangeStart") starts.set(id, index + tag.length);
    else if (name === "commentRangeEnd") ends.set(id, index);
    else if (!references.has(id)) references.set(id, runs.at(-1) ?? index);
  }
  return [...references].flatMap(([id, run]) => {
    const [start, end] = [starts.get(id), ends.get(id)];
    const [startTag, endTag] = [`<w:commentRangeStart w:id="${id}"/>`, `<w:commentRangeEnd w:id="${id}"/>`];
    if (start !== undefined && end !== undefined) return [];
    if (start !== undefined) return [{ at: start, text: endTag }];
    if (end !== undefined) return [{ at: end, text: startTag }];
    return [{ at: run, text: startTag + endTag }];
  });
};

/** `key` nennt Art und Kommentar der Marke. */
type Mark = { from: number; tag: string; key: string };
type Move = Mark & { to: number };
/** Die Absätze einer Kopfzeile, Fußnote, eines Textfelds oder des Textes, soweit gelesen. */
type Story = {
  /** Wo der letzte Absatz endet. */
  end: number | undefined;
  /** Marken, die auf den nächsten Absatz warten, und ihre Kommentare. */
  waiting: Mark[];
  ids: Set<string | undefined>;
};
const newStory = (): Story => ({ end: undefined, waiting: [], ids: new Set() });

/** Ob der Absatz, dessen Inhalt hier beginnt, Eigenschaften hat; die müssen vorn bleiben. */
const hasProperties = (xml: string, content: number) =>
  /^\s*<w:pPr[\s/>]/.test(xml.slice(content, content + 1_000));

/**
 * Wohin die Marken zwischen Absätzen kommen: ein Anfang in den nächsten Absatz, ein Ende in den vorigen, der
 * markierte Text bleibt so derselbe. Liegt kein Absatz zwischen beiden, kommen sie zusammen in den nächsten.
 * Leere Absätze ohne Inhalt (`<w:p/>`) zählen nicht. Findet eine Marke keinen Absatz, bleibt sie, wo sie ist,
 * ebenso jede weitere desselben Kommentars und jede, die es in einem Absatz schon gibt.
 */
const movesIn = (xml: string): Move[] => {
  const open: string[] = [];
  const moves: Move[] = [];
  const stories: Story[] = [newStory()];
  const seen = new Set<string>();
  const inParagraphs = new Set<string>();
  const settle = ({ waiting, ids }: Story, to: number) => {
    for (const mark of waiting.splice(0)) moves.push({ ...mark, to });
    ids.clear();
  };
  const place = ({ end, waiting, ids }: Story, mark: Mark, isStart: boolean) => {
    if (!isStart && end !== undefined && !ids.has(idOf(mark.tag))) {
      moves.push({ ...mark, to: end });
      return;
    }
    waiting.push(mark);
    ids.add(idOf(mark.tag));
  };
  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of xml.matchAll(TAG)) {
    const after = index + tag.length;
    const story = stories.at(-1) ?? newStory();
    if (name.startsWith("commentRange")) {
      const key = `${name} ${idOf(tag)}`;
      if (open.at(-1) === "p") inParagraphs.add(key);
      else if (isWhole(tag) && !seen.has(key))
        place(story, { from: index, tag, key }, name === "commentRangeStart");
      seen.add(key);
    } else if (closing) {
      open.pop();
      if (name === "p") stories[stories.length - 1] = { ...story, end: index };
      if (name === "pPr" && open.at(-1) === "p") settle(story, after);
      if (STORY.test(name)) {
        if (story.end !== undefined) settle(story, story.end);
        stories.pop();
      }
    } else if (attributes.endsWith("/")) {
      if (name === "pPr" && open.at(-1) === "p") settle(story, after);
    } else {
      open.push(name);
      if (STORY.test(name)) stories.push(newStory());
      if (name === "p" && !hasProperties(xml, after)) settle(story, after);
    }
  }
  return moves.filter(({ key }) => !inParagraphs.has(key));
};

/** Setzt alles auf einmal ein; `skip` Zeichen an der Stelle fallen dafür weg. */
const edited = (xml: string, edits: (Insertion & { skip?: number })[]): string => {
  if (edits.length === 0) return xml;
  const sorted = edits.toSorted((a, b) => a.at - b.at);
  const resume = (index: number) => {
    const { at = 0, skip = 0 } = sorted[index] ?? {};
    return at + skip;
  };
  const parts = sorted.map(({ at, text }, index) => xml.slice(resume(index - 1), at) + text);
  return parts.join("") + xml.slice(resume(sorted.length - 1));
};

/** Der Teil einer .docx, in dem jeder Kommentar Anfang und Ende hat, beide in einem Absatz. */
export const withMarksInParagraphs = (part: string): string => {
  if (OPAQUE.test(part)) return part;
  const xml = edited(part, missingMarks(part));
  return edited(
    xml,
    movesIn(xml).flatMap(({ from, to, tag }) => [
      { at: from, skip: tag.length, text: "" },
      { at: to, text: tag },
    ]),
  );
};

/** Die .docx so, dass die Engine jeden Kommentar behält; dieselben Bytes, wenn nichts zu ändern ist. */
export const prepareComments = (docx: Uint8Array): Uint8Array => {
  try {
    const parts = Object.entries(boundedUnzip(docx, (name) => PART.test(name))).map(
      ([name, bytes]) => [name, strFromU8(bytes)] as const,
    );
    const changed = parts.flatMap(([name, xml]) => {
      const placed = xml.includes("<w:comment") ? withMarksInParagraphs(xml) : xml;
      return placed === xml ? [] : [[name, placed]];
    });
    if (changed.length === 0) return docx;
    // Die Datei kann von Fremden kommen: Ausgepackt darf sie nicht zu groß sein.
    return withParts(docx, Object.fromEntries(changed), boundedUnzip(docx));
  } catch (error) {
    // Lieber ohne den Kommentar geöffnet als gar nicht.
    console.warn("Comments in the .docx could not be prepared for the editor.", error);
    return docx;
  }
};
