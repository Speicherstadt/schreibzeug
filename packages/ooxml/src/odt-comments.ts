import { strFromU8, unzipSync } from "fflate";
import { withParts } from "./repack";

/*
 * x2t schreibt die Kopf- und Fußzeile einer .odt in mehrere Seitenvorlagen, einen Kommentar darin aber nur
 * beim ersten Mal ganz; in den anderen steht bloß sein Ende, falls er eins hat. Mit einem solchen Ende öffnet
 * LibreOffice (24.2 geprüft) die ganze Datei nicht (#476). Der Text benutzt oft gerade eine der anderen: Dort
 * muss der Kommentar stehen, sonst sieht man ihn nicht, und beim nächsten Umwandeln geht seine Stelle verloren.
 *
 * Verglichen wird je Kopf- oder Fußzeile: In derselben Seitenvorlage kann die eine gleich und die andere
 * verschieden sein. Jede wird nur einmal zerlegt, denn das läuft beim Speichern im Hauptthread der Seite.
 */

const STYLES = "styles.xml";
const CONTENT = "content.xml";
/** Der Anfang einer Seitenvorlage oder eine ganze Kopf- oder Fußzeile. */
const PAGE_STYLE_OR_AREA =
  /<style:master-page [^<>]*>|<(style:(?:header|footer)(?:-left|-first)?)(?: [^<>]*[^/<>])?>[\s\S]*?<\/\1>/g;
/** Kommentare am Stück, sonst jedes Tag und jeden Text einzeln. */
const PIECE = /<office:annotation[ >][\s\S]*?<\/office:annotation>|<[^<>]*>|[^<]+|</g;
const ANNOTATION_TAG = /<\/?office:annotation(?:[ /][^<>]*)?>/g;
/** Bleibt von einem Absatz oder Textstück nichts als der Kommentar, schreibt x2t es ohne ihn als ein Tag. */
const EMPTY_TEXT = /<(text:(?:p|h|span))((?: [^<>]*[^/<>])?)\/>/g;

/** Anfang (der ganze Kommentar) oder Ende; `at` ist seine Stelle im Umriss. */
type Mark = { name: string; xml: string; at: number; isEnd: boolean };
type Area = {
  xml: string;
  isUsed: boolean;
  /** Die Kopf- oder Fußzeile ohne Kommentare und wo jedes Tag und jeder Text darin und im Umriss anfängt. */
  bare: string;
  pieces: { inBare: number; inOutline: number }[];
  /** Aufbau und Text ohne Kommentare und Stile; deren Namen sind in jeder Seitenvorlage andere. */
  outline: string;
  marks: Mark[];
};
type Move = { from: Area; to: Area; start: Mark };

const nameOf = (tag: string, attribute: "office:name" | "style:name" | "style:next-style-name"): string =>
  new RegExp(` ${attribute}="([^"]*)"`).exec(/^<[^<>]*>/.exec(tag)?.[0] ?? "")?.[1] ?? "";

/** Die Namen der Seitenvorlagen, die der Text benutzt, auch die, die auf eine benutzte folgen. */
const usedPageStyles = (content: string, styles: string): Set<string> => {
  const nextOf = new Map(
    [...styles.matchAll(/<style:master-page [^<>]*>/g)].map(([tag]) => [
      nameOf(tag, "style:name"),
      nameOf(tag, "style:next-style-name"),
    ]),
  );
  const used = new Set(
    [...content.matchAll(/style:master-page-name="([^"]+)"/g)].map(([, name = ""]) => name),
  );
  // Die Schleife läuft auch über das, was sie selbst hinzufügt.
  for (const name of used) {
    const next = nextOf.get(name);
    if (next) used.add(next);
  }
  return used;
};

/** Ob jeder Kommentar Inhalt hat und keiner in einem anderen steht; sonst sind sie nicht zu verschieben. */
const areWhole = (styles: string): boolean => {
  const tags = styles.match(ANNOTATION_TAG) ?? [];
  return (
    tags.length % 2 === 0 &&
    tags.every((tag, at) => !tag.endsWith("/>") && tag.startsWith("</") === (at % 2 === 1))
  );
};

const areaOf = (xml: string, isUsed: boolean): Area => {
  const all = xml.replace(EMPTY_TEXT, "<$1$2></$1>").match(PIECE) ?? [];
  const outlines = all.map((piece) =>
    piece.startsWith("<office:annotation") ? "" : piece.replace(/^(<\/?[^\s/>]*)[^>]*/, "$1"),
  );
  const [pieces, marks]: [Area["pieces"], Mark[]] = [[], []];
  const end = all.reduce(
    ({ inBare, inOutline }, piece, at) => {
      const length = outlines[at]?.length ?? 0;
      if (length > 0) {
        pieces.push({ inBare, inOutline });
        return { inBare: inBare + piece.length, inOutline: inOutline + length };
      }
      const isEnd = piece.startsWith("<office:annotation-end");
      marks.push({ name: nameOf(piece, "office:name"), xml: piece, at: inOutline, isEnd });
      return { inBare, inOutline };
    },
    { inBare: 0, inOutline: 0 },
  );
  pieces.push(end);
  const bare = all.filter((_, at) => outlines[at]).join("");
  return { xml, isUsed, bare, pieces, outline: outlines.join(""), marks };
};

/** Wie weit `a` und `b` von vorn gleich sind; bis `from` sind sie es. */
const sameUntil = (a: string, b: string, from = 0, to = Math.min(a.length, b.length)): number => {
  if (from >= to) return from;
  const middle = Math.ceil((from + to) / 2);
  return a.slice(from, middle) === b.slice(from, middle)
    ? sameUntil(a, b, middle, to)
    : sameUntil(a, b, from, middle - 1);
};

const groupBy = <T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> => {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
};

/** Welche Kommentare aus einer unbenutzten Kopf- oder Fußzeile in welche benutzte kommen. */
const movesBetween = (areas: Area[]): Move[] => {
  const used = areas.filter(({ isUsed }) => isUsed);
  const withEnd = groupBy(
    used.flatMap((area) => area.marks.filter(({ isEnd }) => isEnd).map(({ name }) => ({ name, area }))),
    ({ name }) => name,
  );
  const twins = groupBy(used, ({ outline }) => outline);
  const starts = areas.flatMap((from) =>
    from.marks.filter(({ isEnd }) => !isEnd).map((start) => ({ from, start })),
  );
  const sameName = groupBy(starts, ({ start }) => start.name);
  // Haben Abschnitte dieselbe Kopfzeile, gehört der Kommentar zum letzten, bei dem noch keiner steht: Die
  // erste Seitenvorlage („Standard“) ist bei x2t die des letzten Abschnitts.
  const twinOf = new Map(
    areas.map((area) => {
      const same = twins.get(area.outline) ?? [];
      return [area, same.findLast(({ marks }) => marks.every(({ isEnd }) => isEnd)) ?? same.at(-1)];
    }),
  );
  const ended = new Map(
    areas.map((area) => [area, new Set(area.marks.filter(({ isEnd }) => isEnd).map(({ name }) => name))]),
  );
  return starts.flatMap(({ from, start }) => {
    // Bei gleichen Namen ist nicht zu sagen, welches Ende zu welchem gehört.
    if (from.isUsed || !start.name || sameName.get(start.name)?.length !== 1) return [];
    const to = ended.get(from)?.has(start.name) ? withEnd.get(start.name)?.[0]?.area : twinOf.get(from);
    return to ? [{ from, to, start }] : [];
  });
};

/** Die Kommentare, wie sie in `to` stehen: an derselben Stelle; sind die beiden dort verschieden, vor ihrem Ende. */
const arriving = (to: Area, moves: Move[]): Mark[] => {
  const same = new Map(
    [...new Set(moves.map(({ from }) => from))].map((from) => [from, sameUntil(from.outline, to.outline)]),
  );
  const endOf = new Map(to.marks.filter(({ isEnd }) => isEnd).map(({ name, at }) => [name, at]));
  return moves.map(({ from, start }) => {
    const end = endOf.get(start.name) ?? start.at;
    return { ...start, at: start.at <= (same.get(from) ?? 0) ? Math.min(start.at, end) : end };
  });
};

/**
 * Ohne Enden, zu denen hier kein Anfang steht. Ein Kommentar ohne Ende verliert seinen Namen, wie bei
 * LibreOffice: Mit Namen wartet x2t beim Lesen auf das Ende, und seine Stelle geht verloren.
 */
const withoutLooseEnds = (marks: Mark[]): Mark[] => {
  const started = new Set(marks.filter(({ isEnd }) => !isEnd).map(({ name }) => name));
  const ended = new Set(marks.filter(({ isEnd }) => isEnd).map(({ name }) => name));
  return marks
    .filter(({ name, isEnd }) => !isEnd || started.has(name))
    .map((mark) =>
      ended.has(mark.name)
        ? mark
        : { ...mark, xml: mark.xml.replace(/^(<[^<>]*?) office:name="[^"]*"/, "$1") },
    );
};

/** Wo in `bare` steht, was im Umriss an `at` steht; gesucht wird durch Halbieren. */
const inBare = (pieces: Area["pieces"], at: number, from = 0, to = pieces.length - 1): number => {
  const middle = Math.ceil((from + to) / 2);
  const piece = pieces[middle] ?? { inBare: 0, inOutline: 0 };
  if (from >= to) return piece.inBare + at - piece.inOutline;
  return piece.inOutline <= at ? inBare(pieces, at, middle, to) : inBare(pieces, at, from, middle - 1);
};

const withMarks = (area: Area, marks: Mark[]): string => {
  const placed = marks
    .map(({ xml, at }) => ({ xml, index: inBare(area.pieces, at) }))
    .sort((a, b) => a.index - b.index);
  return (
    placed.map(({ xml, index }, at) => area.bare.slice(placed[at - 1]?.index ?? 0, index) + xml).join("") +
    area.bare.slice(placed.at(-1)?.index ?? 0)
  );
};

const repairArea = (area: Area, leaving: Move[], arrivals: Move[]): string => {
  const gone = new Set(leaving.map(({ start }) => start));
  // Was dazukommt, steht vor dem, was an derselben Stelle schon da ist, also auch vor seinem eigenen Ende.
  const marks = withoutLooseEnds([
    ...arriving(area, arrivals),
    ...area.marks.filter((mark) => !gone.has(mark)),
  ]);
  const isSame =
    marks.length === area.marks.length && marks.every(({ xml }, at) => xml === area.marks[at]?.xml);
  return isSame ? area.xml : withMarks(area, marks);
};

const repairStyles = (styles: string, content: string): string => {
  const used = usedPageStyles(content, styles);
  const found = [...styles.matchAll(PAGE_STYLE_OR_AREA)];
  const areas: Area[] = [];
  found.reduce((isUsed, [xml, kind]) => {
    if (!kind) return used.has(nameOf(xml, "style:name"));
    areas.push(areaOf(xml, isUsed));
    return isUsed;
  }, false);
  const moves = movesBetween(areas);
  const [leaving, arrivals] = [groupBy(moves, ({ from }) => from), groupBy(moves, ({ to }) => to)];
  const repaired = areas
    .map((area) => repairArea(area, leaving.get(area) ?? [], arrivals.get(area) ?? []))
    .values();
  return styles.replace(PAGE_STYLE_OR_AREA, (xml, kind?: string) =>
    kind ? (repaired.next().value ?? xml) : xml,
  );
};

/**
 * Die .odt, in der jeder Kommentar in Kopf- und Fußzeilen ganz ist und zu sehen; sonst dieselben Bytes, auch
 * wenn ein Kommentar leer ist oder in einem anderen steht.
 */
export const repairOdtComments = (odt: Uint8Array): Uint8Array => {
  try {
    const read = (part: string) =>
      strFromU8(unzipSync(odt, { filter: ({ name }) => name === part })[part] ?? new Uint8Array());
    const styles = read(STYLES);
    if (!styles.includes("<office:annotation") || !areWhole(styles)) return odt;
    const repaired = repairStyles(styles, read(CONTENT));
    return repaired === styles ? odt : withParts(odt, { [STYLES]: repaired });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .odt could not be made readable for other programs.", error);
    return odt;
  }
};
