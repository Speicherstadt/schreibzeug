import { strFromU8, strToU8, type Unzipped } from "fflate";
import { repacked } from "./repack";
import { attribute, partOf, type SvgFallbacks, svgKey, targetsOf } from "./svg-fallbacks";

/*
 * x2t bricht beim Speichern an einem SVG ab: Es zeichnet daraus selbst ein Ersatzbild für Programme ohne SVG (core
 * v9.3.2, OOXML/Binary/Presentation/BinaryFileReaderWriter.cpp, GenerateImageExec). Ob ein Bild ein SVG ist, entscheidet
 * es am Inhalt. Steht unter dem Namen ein PNG, kopiert es nur: als „image1.svg“ für das Ersatzbild und als „media1.svg“
 * für das SVG daneben (`svgBlip`). Es bekommt also ein leeres PNG, und danach kommen hier die Originale an ihren Platz:
 * das SVG und das Bild, das in der geöffneten Datei daneben lag, meist ein PNG, manchmal ein JPEG.
 *
 * Gezeichnet wird keins: Ein präpariertes SVG von 2 KB hielte den Tab dabei beliebig lange an.
 */

type MediaFiles = Record<string, Uint8Array>;

const PICTURE_LOST = "PictureLost";
const pictureLost = (name: string) =>
  Object.assign(new Error(`The converter left out ${name}.`), { name: PICTURE_LOST });
/** Ob nichts gespeichert wurde, weil sonst ein Bild fehlte; die Oberfläche sagt es in ihrer Sprache. */
export const isPictureLost = (error: unknown): boolean =>
  error instanceof Error && error.name === PICTURE_LOST;

/** Ein durchsichtiger Bildpunkt. Er bleibt in der Datei, wenn neben dem SVG kein Bild lag. */
const EMPTY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII="),
  (character) => character.charCodeAt(0),
);

/** Was neben einem SVG liegen darf: x2t trägt beides in jeder Datei als Typ ein (core, OOXML/DocxFormat/ContentTypes.cpp), nach dem Anfang. */
const KINDS = [
  { extension: "png", start: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { extension: "jpeg", start: [0xff, 0xd8, 0xff] },
];
const extensionOf = (bytes: Uint8Array) =>
  KINDS.find(({ start }) => start.every((byte, index) => bytes[index] === byte))?.extension;

/** Länger ist kein Name, den x2t beim Öffnen vergibt („image1.svg“). */
const MAX_NAME = 200;

/**
 * Das Ersatzbild für `name`, wie x2t es bekommt. Hinter seinem Ende, wo es kein Programm liest, steht der Schlüssel dieses
 * Speicherns und wofür es steht: Ihn kann kein Bild aus einer fremden Datei tragen.
 */
const standInFor = (name: string, key: string): Uint8Array =>
  new Uint8Array([...EMPTY_PNG, ...strToU8(key + name)]);

/** Wofür dieses Bild steht, wenn es ein Ersatzbild ist. */
const standsFor = (bytes: Uint8Array, key: string): string | undefined => {
  if (bytes.length > EMPTY_PNG.length + key.length + 4 * MAX_NAME) return undefined;
  const [, name] = strFromU8(bytes.subarray(EMPTY_PNG.length)).split(key);
  return name;
};

const IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

/** Der Verweis auf das SVG neben einem Bild (MS-ODRAWXML 2.26.1.1, `svgBlip`; die Kennung aus core, OOXML/PPTXFormat/Logic/ExtP.cpp). */
const svgReference = (id: string) =>
  `<a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${id}"/></a:ext>`;

/**
 * Jedes Bild mit dem Verweis auf sein SVG (`svgIds`, nach der Kennung des Bilds). x2t schreibt ihn nur bei einem
 * eigenen Bild und nur beim ersten Vorkommen (core, OOXML/PPTXFormat/Logic/Pic.cpp), nicht bei der Füllung einer Form,
 * einem Hintergrund oder einem Aufzählungszeichen; dort bliebe sonst nur das PNG.
 */
const withSvgReferences = (xml: string, svgIds: Map<string, string>): string =>
  xml.replace(/<a:blip\s([^<>]*?)(?:\/>|>([\s\S]*?)<\/a:blip>)/g, (blip, attributes, inside = "") => {
    const svg = svgIds.get(attribute(` ${attributes}`, "embed") ?? "");
    if (!svg || inside.includes("svgBlip")) return blip;
    const content = inside.includes("</a:extLst>")
      ? inside.replace("</a:extLst>", `${svgReference(svg)}</a:extLst>`)
      : `${inside}<a:extLst>${svgReference(svg)}</a:extLst>`;
    return `<a:blip ${attributes.trim()}>${content}</a:blip>`;
  });

/** Je Ersatzbild („word/media/image1.svg“) der Name des Originals und wo das Bild daneben jetzt liegt. */
type Pictures = Map<string, { name: string; path: string }>;
/** `svgs`: je Original, wo sein SVG in der Datei liegt. */
type Places = { pictures: Pictures; svgs: Map<string, string> };

const putBack = (parts: Unzipped, media: MediaFiles, fallbacks: SvgFallbacks, key: string): Places => {
  const places: Places = { pictures: new Map(), svgs: new Map() };
  /** Dasselbe Bild neben vielen SVG liegt nur einmal in der Datei. */
  const paths = new Map<Uint8Array, string>();
  for (const [path, bytes] of Object.entries(parts)) {
    const name = standsFor(bytes, key);
    if (name === undefined) continue;
    const [, stem, kind] = /^(.*\/media\/(image|media)\d+)\.svg$/.exec(path) ?? [];
    const original = Object.hasOwn(media, name) ? media[name] : undefined;
    if (!original || !kind) throw new Error(`The converter put ${name} into ${path}.`);
    if (kind === "media") {
      parts[path] = new Uint8Array(original);
      places.svgs.set(name, path);
      continue;
    }
    const beside = fallbacks.get(svgKey(original));
    const extension = beside && extensionOf(beside);
    const picture = beside && extension ? beside : EMPTY_PNG;
    const at = paths.get(picture) ?? `${stem}.${extension ?? "png"}`;
    delete parts[path];
    if (!paths.has(picture)) parts[at] = new Uint8Array(picture);
    paths.set(picture, at);
    places.pictures.set(path, { name, path: at });
  }
  // Lieber nichts speichern als ein PNG, wo ein SVG stand.
  for (const { name } of places.pictures.values()) if (!places.svgs.has(name)) throw pictureLost(name);
  return places;
};

/** Die Beziehungen eines Teils mit den neuen Namen, und je Bild die Kennung der Beziehung zu seinem SVG. */
const related = (xml: string, folder: string, { pictures, svgs }: Places) => {
  const within = (relation: string) =>
    attribute(relation, "TargetMode") === "External" ? undefined : attribute(relation, "Target");
  const known = new Map(
    [...xml.matchAll(/<Relationship\s[^<>]*>/g)].map(([relation]) => [
      within(relation),
      attribute(relation, "Id"),
    ]),
  );
  const svgIds = new Map<string, string>();
  const added: string[] = [];
  const renamed = xml.replace(/<Relationship\s[^<>]*>/g, (relation) => {
    const target = within(relation);
    const [, before = "", inside] = /^((?:\.\.\/)?)(media\/[^/]+)$/.exec(target ?? "") ?? [];
    const picture = pictures.get(`${folder}/${inside}`);
    const svg = picture && svgs.get(picture.name);
    const id = attribute(relation, "Id");
    if (!svg || !id) return relation;
    const inPart = (path: string) => `${before}${path.slice(folder.length + 1)}`;
    const svgId = known.get(inPart(svg)) ?? `${id}svg`;
    if (!known.has(inPart(svg)))
      added.push(`<Relationship Id="${svgId}" Type="${IMAGE}" Target="${inPart(svg)}"/>`);
    svgIds.set(id, svgId);
    return relation.replace(`"${target}"`, `"${inPart(picture.path)}"`);
  });
  return { xml: renamed.replace("</Relationships>", `${added.join("")}</Relationships>`), svgIds };
};

/**
 * Manches Bild einer Präsentation gibt x2t beim Öffnen nicht heraus (Füllungen in Diagrammen und SmartArt), und beim
 * Speichern zeigt der Verweis ins Leere. Neben einem SVG scheiterte das Speichern bisher; dabei bleibt es, statt das Bild
 * still zu verlieren.
 */
const refuseLostPictures = (parts: Unzipped): void => {
  for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels")))
    for (const target of targetsOf(path, strFromU8(bytes)).values())
      if (target.includes("/media/") && !Object.hasOwn(parts, target)) throw pictureLost(target);
};

const MEDIA = "http://schemas.microsoft.com/office/2007/relationships/media";

/**
 * Das Symbol eines Tons oder Films kann ein SVG sein. Dann nennt x2t als eingebetteten Ton die Beziehung zum SVG (core
 * v9.3.2, OOXML/Binary/Presentation/BinaryFileReaderWriter.cpp, WriteImage: `nMediaRId` nimmt die letzte Datei). Der
 * ältere Verweis daneben (`r:link`) stimmt und führt zu derselben Datei.
 */
const withSoundReferences = (xml: string, relations: string, targets: Map<string, string>): string => {
  const embedded = new Map(
    [...relations.matchAll(/<Relationship\s[^<>]*>/g)]
      .filter(([relation]) => attribute(relation, "Type") === MEDIA)
      .map(([relation]) => attribute(relation, "Id") ?? "")
      .map((id) => [targets.get(id), id]),
  );
  if (embedded.size === 0) return xml;
  const end = "</p:nvPr>";
  return xml
    .split(end)
    .map((before) => {
      const link = attribute(/<a:(?:audio|video)File\s[^<>]*>/.exec(before)?.[0] ?? "", "link");
      const id = link && embedded.get(targets.get(link));
      return id ? before.replace(/(<p14:media\s[^<>]*r:embed=")[^"]*/, `$1${id}`) : before;
    })
    .join(end);
};

/** Die Datei aus x2t mit den Originalen aus `media` an der Stelle der Ersatz-PNG mit diesem Schlüssel. */
const withOriginalPictures = (
  file: Uint8Array,
  media: MediaFiles,
  fallbacks: SvgFallbacks,
  key: string,
): Uint8Array =>
  repacked(file, (parts) => {
    const places = putBack(parts, media, fallbacks, key);
    if (places.pictures.size === 0) return;
    for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
      const { xml, svgIds } = related(strFromU8(bytes), path.split("/")[0] ?? "", places);
      if (svgIds.size === 0) continue;
      parts[path] = strToU8(xml);
      const owner = partOf(path);
      const part = parts[owner];
      if (part)
        parts[owner] = strToU8(
          withSoundReferences(withSvgReferences(strFromU8(part), svgIds), xml, targetsOf(path, xml)),
        );
    }
    refuseLostPictures(parts);
  });

/**
 * Ob x2t dieses SVG beim Öffnen aus einem EMF oder WMF gemacht hat; das liegt dann daneben („display2image1.emf“).
 * Aus einer .docx, .xlsx oder .pptx kommt keins mehr hierher (kept-pictures.ts), außer sie ließ sich dort nicht lesen.
 * Dann scheitert das Speichern weiter: An einem EMF stürzt x2t auch beim Öffnen ab, je nach Datei (#528). Mit jedem
 * Speichern entsteht eine neue, und die ginge womöglich nie wieder auf.
 */
const isFromMetafile = (name: string, media: MediaFiles) =>
  ["emf", "wmf"].some((extension) => Object.hasOwn(media, name.replace(/svg$/, extension)));

/** Auch ohne HTTPS im eigenen Netz; `crypto.randomUUID` gibt es dort nicht. */
const newKey = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Die Bilder eines Dokuments, wie x2t sie zum Speichern bekommt, und was danach die Originale in die Datei zurücklegt.
 * `fallbacks` sind die Bilder daneben aus der geöffneten Datei. Null, wenn kein SVG dabei ist.
 */
export const withSvgStandIns = (media: MediaFiles, fallbacks: SvgFallbacks) => {
  // An einem leeren soll x2t abbrechen. Eins, das nicht lädt, kommt gar nicht erst hierher (packages/editor-core/src/media.ts withMediaOf).
  const names = Object.keys(media).filter(
    (name) => name.endsWith(".svg") && media[name]?.length && !isFromMetafile(name, media),
  );
  if (names.length === 0) return null;
  const key = newKey();
  return {
    media: { ...media, ...Object.fromEntries(names.map((name) => [name, standInFor(name, key)])) },
    restore: (file: Uint8Array) => withOriginalPictures(file, media, fallbacks, key),
  };
};
