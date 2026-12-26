import { strFromU8, strToU8, type Unzipped } from "fflate";
import { METAFILE_TYPES, type MetafileKind, metafileKind, metafileSize } from "./metafile";
import { isPlaceholderFor, originalBehind, placeholderFor } from "./placeholder";
import { repacked } from "./repack";
import { withReplaced } from "./replace";
import { attribute, partOf, targetsOf } from "./svg-fallbacks";
import { boundedUnzip, selectEntries } from "./unzip";

/*
 * Zwei Arten von Bildern kommen nicht durch x2t. An einem EMF oder WMF stürzt es ab, je nachdem, wie sein Speicher
 * gerade belegt ist: Es macht beim Öffnen ein SVG daraus. Ein Bild, das nur als Adresse im Dokument steht, will x2t beim Öffnen selbst laden und wartet dann für immer (core
 * v9.3.2, OOXML/Binary/Presentation/imagemanager.cpp GenerateImageID, WriteImage). Geladen wird es auch hier nicht:
 * Sonst erführe ein fremder Server, wer die Datei wann öffnet. x2t bekommt an ihrer Stelle einen Platzhalter mit dem
 * Bild oder der Adresse darin (placeholder.ts), und beim Speichern kommt beides unverändert zurück.
 */

type MediaFiles = Record<string, Uint8Array>;

/** Was der Browser vor x2t aus der Datei macht, und die Adressen, die dabei verschwinden. */
export type Kept = { file: Uint8Array; links: string[] };

/** Mehr Text als das hat keine echte Datei an Beziehungen; eine präparierte hielte den Tab an. */
const MAX_RELATIONS = 8 * 1024 * 1024;
const RELATIONSHIP = /<(?:\w+:)?Relationship\s[^<>]*>/g;

/** Was hinter einem Platzhalter steht: die Art, ein Doppelpunkt und das Bild oder die Adresse. */
const packed = (kind: MetafileKind | "link", content: Uint8Array): Uint8Array => {
  const start = strToU8(`${kind}:`);
  const whole = new Uint8Array(start.length + content.length);
  whole.set(start);
  whole.set(content, start.length);
  return whole;
};

const isPictureLink = (relation: string) =>
  attribute(relation, "TargetMode") === "External" &&
  /\/relationships\/image$/.test(attribute(relation, "Type") ?? "");

/** Die Beziehung mit anderem Ziel; `target` ist schon so geschrieben, wie es im XML steht. */
const retargeted = (relation: string, target: string) =>
  relation.replace(
    /(\sTarget\s*=\s*)(?:"[^"]*"|'[^']*')/,
    (_all, before: string) => `${before}"${target.replaceAll('"', "&quot;")}"`,
  );

/** Die Beziehungen jedes Teils, der ein Bild nur als Adresse kennt. */
const relationsWithLinks = (file: Uint8Array): [path: string, xml: string][] => {
  const relations = Object.entries(boundedUnzip(file, (name) => name.endsWith(".rels")));
  if (relations.reduce((sum, [, { length }]) => sum + length, 0) > MAX_RELATIONS) return [];
  return relations
    .map(([path, bytes]): [string, string] => [path, strFromU8(bytes)])
    .filter(([, xml]) => (xml.match(RELATIONSHIP) ?? []).some(isPictureLink));
};

/** Die Platzhalter für jedes EMF und WMF, nach dem Teil, in dem es liegt; ausgepackt wird nur, was eins ist. */
const metafilePlaceholders = (file: Uint8Array): Record<string, Uint8Array> => {
  const { found } = selectEntries(
    file,
    (name, beginning) => /(?:^|\/)media\/[^/]+$/.test(name) && metafileKind(name, beginning()) !== undefined,
  );
  if (found.length === 0) return {};
  const names = new Set(found.map(({ name }) => name));
  return Object.fromEntries(
    Object.entries(boundedUnzip(file, (name) => names.has(name))).flatMap(([name, bytes]) => {
      const kind = metafileKind(name, bytes);
      return kind ? [[name, placeholderFor(packed(kind, bytes), metafileSize(bytes))]] : [];
    }),
  );
};

/** Die Beziehungen, in denen statt jeder Adresse ein Platzhalter steht, diese Platzhalter und die Adressen. */
const linkPlaceholders = (file: Uint8Array): { parts: Record<string, Uint8Array>; links: string[] } => {
  /** Je Adresse ein Platzhalter, auch wenn das Bild auf jeder Folie steht. */
  const places = new Map<string, string>();
  const placeOf = (link: string) => {
    const place = places.get(link) ?? `schreibzeug/link${places.size + 1}.png`;
    places.set(link, place);
    return place;
  };
  const changed = relationsWithLinks(file).map(([path, xml]) => [
    path,
    strToU8(
      xml.replace(RELATIONSHIP, (relation) => {
        const link = isPictureLink(relation) && attribute(relation, "Target");
        if (!link) return relation;
        return retargeted(relation, `/${placeOf(link)}`).replace(/\sTargetMode\s*=\s*["']External["']/, "");
      }),
    ),
  ]);
  const pictures = [...places].map(([link, place]) => [place, placeholderFor(packed("link", strToU8(link)))]);
  return { parts: Object.fromEntries([...changed, ...pictures]), links: [...places.keys()] };
};

/**
 * Eine .docx, .xlsx oder .pptx, in der ein Platzhalter für jedes Bild steht, an dem x2t abstürzt oder hängen
 * bleibt; dieselben Bytes, wenn keins darin ist oder sie sich hier nicht lesen lässt.
 */
export const keepPictures = (file: Uint8Array): Kept => {
  try {
    const { parts, links } = linkPlaceholders(file);
    const all = { ...parts, ...metafilePlaceholders(file) };
    return { file: Object.keys(all).length === 0 ? file : withReplaced(file, all), links };
  } catch (error) {
    console.warn("The pictures of the file could not be looked through.", error);
    return { file, links: [] };
  }
};

/** Ob eins dieser Bilder ein Platzhalter ist. */
export const hasPlaceholder = (media: MediaFiles): boolean =>
  Object.values(media).some((picture) => originalBehind(picture) !== undefined);

type Original = { kind: "link"; link: string } | { kind: MetafileKind; bytes: Uint8Array };

/** Was an die Stelle dieses Bilds gehört, wenn es ein Platzhalter ist; eine Adresse nur aus `links`. */
const originalOf = (picture: Uint8Array, links: ReadonlySet<string>): Original | undefined => {
  const behind = originalBehind(picture);
  if (!behind) return undefined;
  const colon = behind.indexOf(":".charCodeAt(0));
  const kind = strFromU8(behind.subarray(0, Math.max(0, Math.min(colon, 8))));
  const bytes = behind.subarray(colon + 1);
  if (!isPlaceholderFor(picture, behind, metafileSize(bytes))) return undefined;
  if (kind === "link") {
    const link = strFromU8(bytes);
    return links.has(link) ? { kind, link } : undefined;
  }
  const metafile = metafileKind(`.${kind}`, bytes);
  return metafile === kind ? { kind: metafile, bytes } : undefined;
};

/** Jedes Bild mit einer dieser Kennungen als Verweis nach außen (ECMA-376 Teil 1, 20.1.8.13: `link` statt `embed`). */
const withLinkedBlips = (xml: string, ids: ReadonlySet<string>): string =>
  xml.replace(/<(?:\w+:)?blip\s[^<>]*>/g, (blip) =>
    ids.has(attribute(blip, "embed") ?? "") && attribute(blip, "link") === undefined
      ? blip.replace(/(\s(?:\w+:)?)embed(\s*=)/, "$1link$2")
      : blip,
  );

/** Was aus dem Ziel eines Platzhalters wird: eine Adresse, oder derselbe Name mit der Endung des Originals. */
type Place = { link: string } | { ending: MetafileKind };

const withEnding = (path: string, ending: string) => path.replace(/[^./]*$/, ending);

/** Legt die Originale in die Datei und nennt je Platzhalter, wo sie jetzt liegen. */
const putBack = (parts: Unzipped, links: ReadonlySet<string>): Map<string, Place> => {
  const places = new Map<string, Place>();
  for (const [path, picture] of Object.entries(parts)) {
    const original = originalOf(picture, links);
    if (!original) continue;
    delete parts[path];
    if (original.kind === "link") {
      places.set(path, { link: original.link });
      continue;
    }
    // x2t nummeriert die Bilder durch, unter diesem Namen liegt also noch keins.
    parts[withEnding(path, original.kind)] = original.bytes.slice();
    places.set(path, { ending: original.kind });
  }
  return places;
};

const CONTENT_TYPES = "[Content_Types].xml";

/** Die Liste der Typen mit denen der Metafiles; x2t trägt selbst nur WMF ein (core, OOXML/DocxFormat/ContentTypes.cpp). */
const withMetafileTypes = (xml: string, paths: string[]): string => {
  const missing = Object.entries(METAFILE_TYPES).filter(
    ([extension]) =>
      paths.some((path) => path.endsWith(`.${extension}`)) && !xml.includes(`Extension="${extension}"`),
  );
  const added = missing.map(
    ([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`,
  );
  return xml.replace(/(<(?:\w+:)?Types(?:\s[^<>]*)?>)/, (types) => types + added.join(""));
};

/** Die Beziehungen eines Teils mit den neuen Zielen, und welche davon jetzt nach außen zeigen. */
const relatedTo = (path: string, xml: string, places: Map<string, Place>) => {
  const targets = targetsOf(path, xml);
  const linked = new Set<string>();
  const changed = xml.replace(RELATIONSHIP, (relation) => {
    const id = attribute(relation, "Id") ?? "";
    const place = places.get(targets.get(id) ?? "");
    if (!place) return relation;
    if ("ending" in place)
      return retargeted(relation, withEnding(attribute(relation, "Target") ?? "", place.ending));
    linked.add(id);
    return retargeted(relation, place.link).replace(/\/?>$/, (end) => ` TargetMode="External"${end}`);
  });
  return { xml: changed, linked };
};

/**
 * Die Datei aus x2t mit den Originalen an der Stelle ihrer Platzhalter. Eine Adresse kommt nur zurück, wenn sie in
 * `links` steht: Ein eingefügtes Bild könnte sonst eine mitbringen, und Word riefe sie beim Öffnen ab.
 */
export const restorePictures = (file: Uint8Array, links: ReadonlySet<string>): Uint8Array =>
  repacked(file, (parts) => {
    const places = putBack(parts, links);
    if (places.size === 0) return;
    for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
      const { xml, linked } = relatedTo(path, strFromU8(bytes), places);
      parts[path] = strToU8(xml);
      const owner = partOf(path);
      const part = parts[owner];
      if (part && linked.size > 0) parts[owner] = strToU8(withLinkedBlips(strFromU8(part), linked));
    }
    const types = parts[CONTENT_TYPES];
    if (types) parts[CONTENT_TYPES] = strToU8(withMetafileTypes(strFromU8(types), Object.keys(parts)));
  });
