import { strFromU8 } from "fflate";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/*
 * Die Engine behält einen Kommentar nur, wenn seine Marken in Absätzen stehen. Erlaubt sind sie auch dazwischen
 * (ISO/IEC 29500-1, EG_RangeMarkupElements). Dort liest x2t sie noch, die Engine lässt sie aber weg: Der
 * Kommentar steht ohne Textstelle in der Spalte und fehlt nach dem nächsten Speichern (#557).
 */

/** Teile, in denen eine Kommentarmarke stehen kann; der Name des Hauptteils ist frei, üblich sind diese. */
const PART = /^word\/(?:document|header|footer|footnotes|endnotes)\d*\.xml$/;
/** Ein Tag, dessen Attribute `>` enthalten dürfen, `<` aber nie: So endet die Suche immer am nächsten Tag. */
const ATTRIBUTES = `(?:[^<>"']|"[^<"]*"|'[^<']*')*`;
/** Absätze, ihre Eigenschaften, was Absätze für sich hat, und die Marken. */
const TAG = new RegExp(
  `<(/?)w:(p|pPr|body|hdr|ftr|footnote|endnote|txbxContent|commentRangeStart|commentRangeEnd)(?=[\\s/>])(${ATTRIBUTES})>`,
  "g",
);
/** Darin stünden Tags, die keine sind; Textprogramme schreiben es nicht. */
const OPAQUE = /<!--|<!\[CDATA\[/;
/** Was seine Absätze für sich hat. */
const STORY = /^(?:body|hdr|ftr|footnote|endnote|txbxContent)$/;
const idOf = (tag: string) => / w:id=["']([^"']*)/.exec(tag)?.[1];

type Mark = { from: number; tag: string };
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
 * Leere Absätze ohne Inhalt (`<w:p/>`) zählen nicht. Findet eine Marke keinen Absatz, bleibt sie, wo sie ist.
 */
const movesIn = (xml: string): Move[] => {
  const open: string[] = [];
  const moves: Move[] = [];
  const stories: Story[] = [newStory()];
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
      if (open.at(-1) !== "p") place(story, { from: index, tag }, name === "commentRangeStart");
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
  return moves;
};

/** Der Teil einer .docx, in dem jede Kommentarmarke in einem Absatz steht. */
export const withMarksInParagraphs = (xml: string): string => {
  const moves = OPAQUE.test(xml) ? [] : movesIn(xml);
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
