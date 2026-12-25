import { strFromU8, strToU8, type Unzipped } from "fflate";
import { repacked } from "./repack";
import { partOf, type SvgFallback } from "./svg-fallbacks";

/*
 * x2t bricht beim Speichern an einem SVG ab: Es zeichnet daraus selbst ein Ersatzbild für Programme ohne SVG (core
 * v9.3.2, OOXML/Binary/Presentation/BinaryFileReaderWriter.cpp, GenerateImageExec). Ob ein Bild ein SVG ist, entscheidet
 * es am Inhalt. Steht unter dem Namen ein PNG, kopiert es nur: als „image1.svg“ für das Ersatzbild und als „media1.svg“
 * für das SVG daneben (`svgBlip`). Danach kommt hier das Original an seinen Platz, und das Ersatzbild heißt, was es ist.
 *
 * Das Ersatzbild ist das PNG, das schon in der geöffneten Datei neben dem SVG lag. Hier wird keins gezeichnet: Ein
 * präpariertes SVG von 2 KB hielte den Tab dabei beliebig lange an.
 */

type MediaFiles = Record<string, Uint8Array>;

/** Ein durchsichtiger Bildpunkt, wenn neben dem SVG kein PNG lag. */
const EMPTY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII="),
  (character) => character.charCodeAt(0),
);

/** Das Ende eines PNG: der leere Block IEND mit seiner Prüfsumme. Was dahinter steht, liest kein Programm. */
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
/** Länger ist kein Name, den x2t beim Öffnen vergibt („image1.svg“). */
const MAX_NAME = 200;

/**
 * Das Ersatz-PNG für das Bild `name`, wie x2t es bekommt. Dahinter steht, wofür es steht, und davor der Schlüssel
 * dieses Speicherns: Ihn kann kein Bild aus einer fremden Datei tragen.
 */
const standInFor = (name: string, png: Uint8Array, key: string): Uint8Array => {
  const mark = strToU8(key + name);
  const standIn = new Uint8Array(png.length + mark.length);
  standIn.set(png);
  standIn.set(mark, png.length);
  return standIn;
};

const endsAsPng = (bytes: Uint8Array, end = bytes.length) =>
  PNG_END.every((byte, index) => bytes[end - PNG_END.length + index] === byte);

const readStandIn = (bytes: Uint8Array, key: string): { name: string; png: Uint8Array } | null => {
  const from = Math.max(0, bytes.length - key.length - MAX_NAME);
  const at = strFromU8(bytes.subarray(from), true).lastIndexOf(key);
  const end = from + at;
  if (at < 0 || !endsAsPng(bytes, end)) return null;
  return { name: strFromU8(bytes.subarray(end + key.length)), png: bytes.slice(0, end) };
};

const IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

/** Der Verweis auf das SVG neben einem Bild (MS-ODRAWXML 2.2.5, `svgBlip`). */
const svgReference = (id: string) =>
  `<a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${id}"/></a:ext>`;

/**
 * Jedes Bild mit dem Verweis auf sein SVG (`svgIds`, nach der Kennung des Bilds). x2t schreibt ihn nur bei einem
 * eigenen Bild und nur beim ersten Vorkommen (core, OOXML/PPTXFormat/Logic/Pic.cpp), nicht bei der Füllung einer Form,
 * einem Hintergrund oder einem Aufzählungszeichen; dort bliebe sonst nur das PNG.
 */
const withSvgReferences = (xml: string, svgIds: Map<string, string>): string =>
  xml.replace(
    /<a:blip r:embed="([^"]*)"([^>]*?)(?:\/>|>([\s\S]*?)<\/a:blip>)/g,
    (blip, id, attributes, inside = "") => {
      const svg = svgIds.get(id);
      if (!svg || inside.includes("svgBlip")) return blip;
      const content = inside.includes("</a:extLst>")
        ? inside.replace("</a:extLst>", `${svgReference(svg)}</a:extLst>`)
        : `${inside}<a:extLst>${svgReference(svg)}</a:extLst>`;
      return `<a:blip r:embed="${id}"${attributes}>${content}</a:blip>`;
    },
  );

/** Je Ersatzbild („word/media/image1.svg“) der Name des Originals, und je Original, wo sein SVG in der Datei liegt. */
type Places = { pictures: Map<string, string>; svgs: Map<string, string> };

const putBack = (parts: Unzipped, media: MediaFiles, key: string): Places => {
  const places: Places = { pictures: new Map(), svgs: new Map() };
  for (const [path, bytes] of Object.entries(parts)) {
    const standIn = readStandIn(bytes, key);
    if (!standIn) continue;
    const [, stem, kind] = /^(.*\/media\/(image|media)\d+)\.svg$/.exec(path) ?? [];
    const original = Object.hasOwn(media, standIn.name) ? media[standIn.name] : undefined;
    if (kind === "media" && original) {
      parts[path] = new Uint8Array(original);
      places.svgs.set(standIn.name, path);
    } else if (kind === "image") {
      delete parts[path];
      parts[`${stem}.png`] = new Uint8Array(standIn.png);
      places.pictures.set(path, standIn.name);
    } else throw new Error(`The converter put ${standIn.name} into ${path}.`);
  }
  // Lieber nichts speichern als ein PNG, wo ein SVG stand.
  for (const name of places.pictures.values())
    if (!places.svgs.has(name)) throw new Error(`The converter left out ${name}.`);
  return places;
};

const idOf = (relation: string) => /\bId="([^"]*)"/.exec(relation)?.[1];

/** Die Beziehungen eines Teils mit den neuen Namen, und je Bild die Kennung der Beziehung zu seinem SVG. */
const related = (xml: string, folder: string, { pictures, svgs }: Places) => {
  const known = new Map(
    [...xml.matchAll(/<Relationship\s[^<>]*?\bTarget="([^"]*)"[^<>]*>/g)].map(([relation, target]) => [
      target,
      idOf(relation),
    ]),
  );
  const svgIds = new Map<string, string>();
  const added: string[] = [];
  const renamed = xml.replace(
    /<Relationship\s[^<>]*?\bTarget="((?:\.\.\/)?)(media\/[^"/]+)\.svg"[^<>]*>/g,
    (relation, before, stem) => {
      const svg = svgs.get(pictures.get(`${folder}/${stem}.svg`) ?? "");
      const id = idOf(relation);
      if (!svg || !id) return relation;
      const target = `${before}${svg.slice(folder.length + 1)}`;
      const svgId = known.get(target) ?? `${id}svg`;
      if (!known.has(target)) added.push(`<Relationship Id="${svgId}" Type="${IMAGE}" Target="${target}"/>`);
      svgIds.set(id, svgId);
      return relation.replace(`${stem}.svg"`, `${stem}.png"`);
    },
  );
  return { xml: renamed.replace("</Relationships>", `${added.join("")}</Relationships>`), svgIds };
};

/** Die Datei aus x2t mit den Originalen aus `media` an der Stelle der Ersatz-PNG mit diesem Schlüssel. */
const withOriginalPictures = (file: Uint8Array, media: MediaFiles, key: string): Uint8Array =>
  repacked(file, (parts) => {
    const places = putBack(parts, media, key);
    if (places.pictures.size === 0) return;
    for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
      const { xml, svgIds } = related(strFromU8(bytes), path.split("/")[0] ?? "", places);
      if (svgIds.size === 0) continue;
      parts[path] = strToU8(xml);
      const owner = partOf(path);
      const part = parts[owner];
      if (part) parts[owner] = strToU8(withSvgReferences(strFromU8(part), svgIds));
    }
  });

/**
 * Ob x2t dieses SVG beim Öffnen aus einem EMF oder WMF gemacht hat; das liegt dann daneben („display2image1.emf“).
 * Dafür gibt es keinen Ersatz, das Speichern scheitert weiter: An einem EMF stürzt x2t auch beim Öffnen ab, je nach
 * Datei (#528). Mit jedem Speichern entsteht eine neue, und die ginge womöglich nie wieder auf.
 */
const isFromMetafile = (name: string, media: MediaFiles) =>
  ["emf", "wmf"].some((extension) => Object.hasOwn(media, name.replace(/svg$/, extension)));

const isSame = (one: Uint8Array, other: Uint8Array) =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

/**
 * Die Bilder eines Dokuments, wie x2t sie zum Speichern bekommt, und was danach die Originale in die Datei zurücklegt.
 * `fallbacks` sind die PNG aus der geöffneten Datei. Null, wenn kein SVG dabei ist.
 */
export const withSvgStandIns = (media: MediaFiles, fallbacks: readonly SvgFallback[]) => {
  // Ein leeres hat nicht geladen; daran soll x2t abbrechen (packages/editor-core/src/media.ts withMediaOf).
  const svgs = Object.entries(media).filter(
    ([name, bytes]) => name.endsWith(".svg") && bytes.length > 0 && !isFromMetafile(name, media),
  );
  if (svgs.length === 0) return null;
  const key = crypto.randomUUID();
  const standIns = svgs.map(([name, svg]) => {
    const beside = fallbacks.find((fallback) => endsAsPng(fallback.png) && isSame(fallback.svg, svg));
    return [name, standInFor(name, beside?.png ?? EMPTY_PNG, key)] as const;
  });
  return {
    media: { ...media, ...Object.fromEntries(standIns) },
    restore: (file: Uint8Array) => withOriginalPictures(file, media, key),
  };
};
