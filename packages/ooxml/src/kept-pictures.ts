import { strFromU8, strToU8 } from "fflate";
import { isPlaceholderFor, originalBehind, placeholderFor } from "./placeholder";
import { repacked } from "./repack";
import { withReplaced } from "./replace";
import { attribute, partOf, targetsOf } from "./svg-fallbacks";
import { boundedUnzip } from "./unzip";

/*
 * Ein Bild, das nur als Adresse im Dokument steht, will x2t beim Öffnen selbst laden und wartet dann für immer (core
 * v9.3.2, OOXML/Binary/Presentation/imagemanager.cpp WriteImage). Geladen wird es auch hier nicht: Sonst erführe ein
 * fremder Server, wer die Datei wann öffnet. x2t bekommt an seiner Stelle einen Platzhalter mit der Adresse darin
 * (placeholder.ts), und beim Speichern kommt der Verweis zurück.
 */

type MediaFiles = Record<string, Uint8Array>;

/** Was der Browser vor x2t aus der Datei macht, und die Adressen, die dabei verschwinden. */
export type Kept = { file: Uint8Array; links: string[] };

/** Mehr Text als das hat keine echte Datei an Beziehungen; eine präparierte hielte den Tab an. */
const MAX_RELATIONS = 8 * 1024 * 1024;
const RELATIONSHIP = /<(?:\w+:)?Relationship\s[^<>]*>/g;
const LINK = "link:";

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

const withPlaceholders = (file: Uint8Array): Kept => {
  const related = relationsWithLinks(file);
  if (related.length === 0) return { file, links: [] };
  /** Je Adresse ein Platzhalter, auch wenn das Bild auf jeder Folie steht. */
  const places = new Map<string, string>();
  const placeOf = (link: string) => {
    const place = places.get(link) ?? `schreibzeug/link${places.size + 1}.png`;
    places.set(link, place);
    return place;
  };
  const changed = related.map(([path, xml]) => [
    path,
    strToU8(
      xml.replace(RELATIONSHIP, (relation) => {
        const link = isPictureLink(relation) && attribute(relation, "Target");
        if (!link) return relation;
        return retargeted(relation, `/${placeOf(link)}`).replace(/\sTargetMode\s*=\s*["']External["']/, "");
      }),
    ),
  ]);
  const pictures = [...places].map(([link, place]) => [place, placeholderFor(strToU8(LINK + link))]);
  return {
    file: withReplaced(file, Object.fromEntries([...changed, ...pictures])),
    links: [...places.keys()],
  };
};

/**
 * Eine .docx, .xlsx oder .pptx, in der ein Platzhalter für jedes Bild steht, an dem x2t hängen bliebe; dieselben
 * Bytes, wenn keins darin ist oder sie sich hier nicht lesen lässt.
 */
export const keepPictures = (file: Uint8Array): Kept => {
  try {
    return withPlaceholders(file);
  } catch (error) {
    console.warn("The pictures of the file could not be looked through.", error);
    return { file, links: [] };
  }
};

/** Ob eins dieser Bilder ein Platzhalter ist. */
export const hasPlaceholder = (media: MediaFiles): boolean =>
  Object.values(media).some((picture) => originalBehind(picture) !== undefined);

/** Die Adresse hinter einem Platzhalter, wenn sie schon in der geöffneten Datei stand. */
const linkBehind = (picture: Uint8Array, links: ReadonlySet<string>): string | undefined => {
  const original = originalBehind(picture);
  if (!original || !isPlaceholderFor(picture, original)) return undefined;
  const text = strFromU8(original);
  const link = text.slice(LINK.length);
  return text.startsWith(LINK) && links.has(link) ? link : undefined;
};

/** Jedes Bild mit einer dieser Kennungen als Verweis nach außen (ECMA-376 Teil 1, 20.1.8.13: `link` statt `embed`). */
const withLinkedBlips = (xml: string, ids: ReadonlySet<string>): string =>
  xml.replace(/<(?:\w+:)?blip\s[^<>]*>/g, (blip) =>
    ids.has(attribute(blip, "embed") ?? "") && attribute(blip, "link") === undefined
      ? blip.replace(/(\s(?:\w+:)?)embed(\s*=)/, "$1link$2")
      : blip,
  );

/**
 * Die Datei aus x2t mit den Originalen an der Stelle ihrer Platzhalter. Eine Adresse kommt nur zurück, wenn sie in
 * `links` steht: Ein eingefügtes Bild könnte sonst eine mitbringen, und Word riefe sie beim Öffnen ab.
 */
export const restorePictures = (file: Uint8Array, links: ReadonlySet<string>): Uint8Array =>
  repacked(file, (parts) => {
    const linked = new Map(
      Object.entries(parts).flatMap(([path, bytes]) => {
        const link = linkBehind(bytes, links);
        return link === undefined ? [] : [[path, link] as const];
      }),
    );
    if (linked.size === 0) return;
    for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
      const xml = strFromU8(bytes);
      const targets = targetsOf(path, xml);
      const ids = new Set([...targets].filter(([, target]) => linked.has(target)).map(([id]) => id));
      if (ids.size === 0) continue;
      parts[path] = strToU8(
        xml.replace(RELATIONSHIP, (relation) => {
          const link = linked.get(targets.get(attribute(relation, "Id") ?? "") ?? "");
          return link === undefined
            ? relation
            : retargeted(relation, link).replace(/\s*(\/?>)$/, ' TargetMode="External"$1');
        }),
      );
      const owner = partOf(path);
      const part = parts[owner];
      if (part) parts[owner] = strToU8(withLinkedBlips(strFromU8(part), ids));
    }
    for (const path of linked.keys()) delete parts[path];
  });
