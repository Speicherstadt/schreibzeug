import { strFromU8, type Unzipped, unzipSync } from "fflate";
import { boundedUnzip, MAX_UNZIPPED_BYTES } from "./unzip";

/** Die Bilder, die neben einem SVG liegen, für Programme ohne SVG; nach dem Inhalt des SVG (`svgKey`). */
export type SvgFallbacks = Map<string, Uint8Array>;

/** Der ganze Inhalt: Ein Vergleich aller SVG miteinander dauerte bei vielen ähnlichen Sekunden. */
export const svgKey = (svg: Uint8Array): string => strFromU8(svg, true);

/** Ein Attribut, ohne auf seinen Namensraum zu achten: Der heißt meist `r`, aber nicht immer. */
export const attribute = (tag: string, name: string) =>
  new RegExp(`\\s(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined);

/** Der Teil, zu dem eine Liste von Beziehungen gehört: „word/_rels/document.xml.rels“ → „word/document.xml“. */
export const partOf = (relations: string) => relations.replace(/_rels\/([^/]+)\.rels$/, "$1");

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** Wohin die Beziehungen eines Teils in der Datei zeigen, nach ihrer Kennung (ECMA-376 Teil 2, 5. Ausgabe, 6.5). */
export const targetsOf = (relations: string, xml: string): Map<string, string> =>
  new Map(
    [...xml.matchAll(/<(?:\w+:)?Relationship\s[^<>]*>/g)].flatMap(([relation]) => {
      const [id, target] = [attribute(relation, "Id"), attribute(relation, "Target")];
      if (!id || !target || attribute(relation, "TargetMode") === "External") return [];
      const base = `file:///${partOf(relations)}`;
      return URL.canParse(target, base)
        ? [[id, decoded(new URL(target, base).pathname.slice(1))] as const]
        : [];
    }),
  );

/** Die Bilder eines Teils mit einem SVG daneben, als Kennungen der Beziehungen: das Bild und sein SVG. */
const pairsIn = (xml: string): [picture: string, svg: string][] =>
  xml.split("</a:blip>").flatMap((before) => {
    const at = before.lastIndexOf("<a:blip ");
    if (at < 0) return [];
    const blip = before.slice(at);
    const picture = attribute(blip.slice(0, blip.indexOf(">")), "embed");
    const tag = (blip.match(/<[^<>]*>/g) ?? []).find((one) => /^<(?:\w+:)?svgBlip\s/.test(one));
    const svg = attribute(tag ?? "", "embed");
    return picture && svg ? [[picture, svg]] : [];
  });

const isSvg = (name: string) => /\.svg$/i.test(name);

type Entry = { name: string; size: number; originalSize: number };

/** Mehr Text liest hier niemand; echte Dateien bleiben weit darunter, und präparierte hielten den Tab an. */
const MAX_RELATIONS = 8 * 1024 * 1024;
const MAX_OWNERS = 32 * 1024 * 1024;
/** Der Ordner eines Teils steht in jedem Ziel seiner Beziehungen, in der Adresse wird aus „ü“ dort „%C3%BC“. */
const MAX_PATH = 300;
/** Kürzer ist kein Eintrag im Verzeichnis (APPNOTE 4.3.12). */
const MIN_ENTRY = 46;

const entriesIn = (file: Uint8Array): Entry[] => {
  const entries: Entry[] = [];
  unzipSync(file, {
    filter: ({ name, size, originalSize }) => {
      // fflate glaubt der genannten Zahl und zählt hinter dem Ende der Datei weiter.
      if (entries.length * MIN_ENTRY > file.length) throw new Error("More entries than fit into the file.");
      entries.push({ name, size, originalSize });
      return false;
    },
  });
  return entries;
};

/** Diese Teile der Datei, ausgepackt zusammen höchstens `limit`; entpackt wird nur, was gebraucht wird. */
const partsOf = (
  file: Uint8Array,
  entries: readonly Entry[],
  names: Iterable<string>,
  limit = MAX_UNZIPPED_BYTES,
): Unzipped => {
  const wanted = new Set(names);
  const chosen = entries.filter(({ name }) => wanted.has(name));
  if (chosen.some(({ name }) => encodeURI(name).length > MAX_PATH))
    throw new Error("A part has too long a name.");
  if (chosen.reduce((sum, { size }) => sum + size, 0) > file.length)
    throw new Error("The parts are larger than the file.");
  if (chosen.reduce((sum, { originalSize }) => sum + originalSize, 0) > limit)
    throw new Error("The parts are too large.");
  return boundedUnzip(file, (name) => wanted.has(name));
};

const own = (parts: Unzipped, name: string | undefined) =>
  name !== undefined && Object.hasOwn(parts, name) ? parts[name] : undefined;

const readFallbacks = (file: Uint8Array): SvgFallbacks => {
  const entries = entriesIn(file);
  if (!entries.some(({ name }) => isSvg(name))) return new Map();
  const relations = partsOf(
    file,
    entries,
    entries.map(({ name }) => name).filter((name) => name.endsWith(".rels")),
    MAX_RELATIONS,
  );
  const related = Object.entries(relations)
    .map(([path, bytes]) => ({ part: partOf(path), targets: targetsOf(path, strFromU8(bytes)) }))
    .filter(({ targets }) => [...targets.values()].some(isSvg));
  const owners = partsOf(
    file,
    entries,
    related.map(({ part }) => part),
    MAX_OWNERS,
  );
  const pairs = related.flatMap(({ part, targets }) =>
    pairsIn(strFromU8(own(owners, part) ?? new Uint8Array())).map(
      ([picture, svg]) => [targets.get(picture) ?? "", targets.get(svg) ?? ""] as const,
    ),
  );
  const pictures = partsOf(file, entries, pairs.flat());
  /** Je SVG ein Bild, auch wenn es auf jeder Folie liegt. */
  const bySvg = new Map(pairs.map(([picture, svg]) => [svg, picture]));
  return new Map(
    [...bySvg].flatMap(([svgPath, picturePath]) => {
      const [svg, picture] = [own(pictures, svgPath), own(pictures, picturePath)];
      return svg && picture ? [[svgKey(svg), picture] as const] : [];
    }),
  );
};

/**
 * Die Bilder, die in einer .docx, .xlsx oder .pptx neben einem SVG liegen, fast immer PNG. x2t gibt beim Öffnen nur das
 * SVG heraus und verliert das Bild. Keine, wenn sich die Datei hier nicht lesen lässt oder die Bilder oder die Teile
 * dafür zu groß sind.
 */
export const svgFallbacks = (file: Uint8Array): SvgFallbacks => {
  try {
    return readFallbacks(file);
  } catch {
    return new Map();
  }
};
