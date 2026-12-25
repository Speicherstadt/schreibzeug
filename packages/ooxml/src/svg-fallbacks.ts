import { strFromU8, type Unzipped } from "fflate";
import { boundedUnzip } from "./unzip";

/** Ein SVG der Datei und das PNG daneben, das Programme ohne SVG zeigen. */
export type SvgFallback = { svg: Uint8Array; png: Uint8Array };

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Der Teil, zu dem eine Liste von Beziehungen gehört: „word/_rels/document.xml.rels“ → „word/document.xml“. */
export const partOf = (relations: string) => relations.replace(/_rels\/([^/]+)\.rels$/, "$1");

/** Wohin die Beziehungen eines Teils in der Datei zeigen, nach ihrer Kennung (ECMA-376 Teil 2, 9.3). */
const targetsOf = (relations: string, xml: string): Map<string, string> =>
  new Map(
    [...xml.matchAll(/<Relationship\s[^<>]*>/g)].flatMap(([relation]) => {
      const [id, target] = [attribute(relation, "Id"), attribute(relation, "Target")];
      if (!id || !target || attribute(relation, "TargetMode") === "External") return [];
      const base = `file:///${partOf(relations)}`;
      return URL.canParse(target, base) ? [[id, new URL(target, base).pathname.slice(1)] as const] : [];
    }),
  );

/** Die Bilder eines Teils mit einem SVG daneben, als Kennungen der Beziehungen: das Bild und sein SVG. */
const pairsIn = (xml: string): [picture: string, svg: string][] =>
  xml.split("</a:blip>").flatMap((before) => {
    const blip = before.slice(Math.max(0, before.lastIndexOf("<a:blip ")));
    const [, svg] = /svgBlip\s([^<>]*)>/.exec(blip) ?? [];
    const picture = attribute(blip.slice(0, blip.indexOf(">")), "r:embed");
    const beside = svg && attribute(` ${svg}`, "r:embed");
    return picture && beside ? [[picture, beside]] : [];
  });

/** Diese Teile der Datei; entpackt wird nur, was gebraucht wird. */
const partsOf = (file: Uint8Array, names: Iterable<string>): Unzipped => {
  const wanted = new Set(names);
  return boundedUnzip(file, (name) => wanted.has(name));
};

const readFallbacks = (file: Uint8Array): SvgFallback[] => {
  const names: string[] = [];
  boundedUnzip(file, (name) => names.push(name) < 0);
  if (!names.some((name) => name.endsWith(".svg"))) return [];
  const relations = partsOf(
    file,
    names.filter((name) => name.endsWith(".rels")),
  );
  const related = Object.entries(relations)
    .map(([path, bytes]) => ({ part: partOf(path), targets: targetsOf(path, strFromU8(bytes)) }))
    .filter(({ targets }) => [...targets.values()].some((target) => target.endsWith(".svg")));
  const owners = partsOf(
    file,
    related.map(({ part }) => part),
  );
  const pairs = related.flatMap(({ part, targets }) =>
    pairsIn(strFromU8(owners[part] ?? new Uint8Array())).map(
      ([picture, svg]) => [targets.get(picture) ?? "", targets.get(svg) ?? ""] as const,
    ),
  );
  const pictures = partsOf(file, pairs.flat());
  /** Je SVG ein PNG, auch wenn es auf jeder Folie liegt. */
  const bySvg = new Map(pairs.map(([png, svg]) => [svg, png]));
  return [...bySvg].flatMap(([svgPath, pngPath]) => {
    const [svg, png] = [pictures[svgPath], pictures[pngPath]];
    return svg && png ? [{ svg, png }] : [];
  });
};

/**
 * Die PNG, die in einer .docx, .xlsx oder .pptx neben einem SVG liegen. x2t gibt beim Öffnen nur das SVG heraus und
 * verliert das PNG. Keine, wenn sich die Datei hier nicht lesen lässt oder zu groß ist; dann entscheidet x2t.
 */
export const svgFallbacks = (file: Uint8Array): SvgFallback[] => {
  try {
    return readFallbacks(file);
  } catch {
    return [];
  }
};
