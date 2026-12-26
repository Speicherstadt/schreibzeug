import { strFromU8, strToU8, type Unzipped } from "fflate";
import { changedEmbedded, changeEmbedded } from "./embedded-files";
import { metafileKind, metafileSize } from "./metafile";
import { isBitmap, PICTURE_TYPES, type PictureKind, rareKind } from "./picture-formats";
import { isPreview, type Previews, previewOf } from "./picture-previews";
import { isPlaceholderFor, mayBePlaceholder, originalBehind, placeholderFor } from "./placeholder";
import { rarePictures } from "./rare-pictures";
import { isExternal, isOfType, pointedOutside, RELATIONSHIP, relationsOf, retargeted } from "./relations";
import { repacked } from "./repack";
import { withReplaced } from "./replace";
import { attribute, partOf, targetsOf } from "./svg-fallbacks";
import { boundedUnzip, isArchiveTooLarge, selectEntries } from "./unzip";

/*
 * Drei Arten von Bildern kommen nicht durch x2t. An einem EMF oder WMF stürzt es ab, je nachdem, wie sein Speicher
 * gerade belegt ist: Es macht beim Öffnen ein SVG daraus. Seltene Formate wie PICT verliert es, oder es bricht daran ab
 * (picture-formats.ts). Ein Bild, das nur als Adresse im Dokument steht, will x2t beim Öffnen selbst laden und wartet dann für immer (core
 * v9.3.2, OOXML/Binary/Presentation/imagemanager.cpp GenerateImageID, WriteImage). Geladen wird es auch hier nicht:
 * Sonst erführe ein fremder Server, wer die Datei wann öffnet. x2t bekommt an ihrer Stelle einen Platzhalter mit dem
 * Bild oder der Adresse darin (placeholder.ts), und beim Speichern kommt beides unverändert zurück.
 */

type MediaFiles = Record<string, Uint8Array>;
const isMedia = (name: string) => /(?:^|\/)media\/[^/]+$/.test(name);

/** Was der Browser vor x2t aus der Datei macht, und die Adressen, die dabei verschwinden. */
export type Kept = { file: Uint8Array; links: string[] };

/** Was hinter einem Platzhalter steht: die Art, ein Doppelpunkt und das Bild oder die Adresse. */
const packed = (kind: PictureKind | "link", content: Uint8Array): Uint8Array => {
  const start = strToU8(`${kind}:`);
  const whole = new Uint8Array(start.length + content.length);
  whole.set(start);
  whole.set(content, start.length);
  return whole;
};

const isPictureLink = (relation: string) => isExternal(relation) && isOfType(relation, ["image"]);

type Replaced = Record<string, Uint8Array>;

/** Was `make` ersetzt, oder nichts, wenn es dafür zu viel auspacken müsste; das Übrige der Datei bleibt davon frei. */
const unlessTooLarge = (make: () => Replaced): Replaced => {
  try {
    return make();
  } catch (error) {
    if (!isArchiveTooLarge(error)) throw error;
    console.warn("Some pictures of the file are too large to keep.", error);
    return {};
  }
};

/** Die Platzhalter für diese Bilder. */
const placeholdersOf = (file: Uint8Array, names: ReadonlySet<string>): Replaced => {
  if (names.size === 0) return {};
  return Object.fromEntries(
    Object.entries(boundedUnzip(file, (name) => names.has(name))).flatMap(([name, bytes]) => {
      const kind = rareKind(name, bytes);
      return kind ? [[name, placeholderFor(packed(kind, bytes), metafileSize(bytes))]] : [];
    }),
  );
};

/**
 * Die Bilder, die x2t nicht verträgt, nach dem Teil, in dem sie liegen; die Metafiles für sich, denn an ihnen stürzt es
 * auch ab, wenn daneben zu große Scans liegen. Ein BMP gehört nur in einer eingebetteten Datei dazu, sonst wandelt es
 * der Browser (`rareKind`).
 */
const pictureNames = (
  file: Uint8Array,
  isInside: boolean,
): { metafiles: Set<string>; others: Set<string> } => {
  const metafiles = new Set(
    selectEntries(
      file,
      (name, beginning) => isMedia(name) && metafileKind(name, beginning()) !== undefined,
    ).found.map(({ name }) => name),
  );
  const rare = rarePictures(file, (beginning) => isInside || !isBitmap(beginning));
  return { metafiles, others: new Set([...rare].filter((name) => !metafiles.has(name))) };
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
  const linking = relationsOf(file).filter(([, xml]) => (xml.match(RELATIONSHIP) ?? []).some(isPictureLink));
  const changed = linking.map(([path, xml]) => [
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

/** Wie `keepPictures` eine eingebettete Datei ändert, wenn es sein muss; in ihr sucht niemand nach weiteren. */
const planInside = (file: Uint8Array) => {
  const { parts, links } = linkPlaceholders(file);
  const { metafiles, others } = pictureNames(file, true);
  const names = new Set([...metafiles, ...others]);
  if (names.size === 0 && links.length === 0) return undefined;
  const make = () => withReplaced(file, { ...parts, ...placeholdersOf(file, names) });
  return { links, make };
};

/**
 * Eine .docx, .xlsx oder .pptx, in der ein Platzhalter für jedes Bild steht, das x2t verliert oder an dem es abstürzt
 * oder hängen bleibt, auch in den Dateien, die darin eingebettet sind; dieselben Bytes, wenn keins darin ist oder sie
 * sich hier nicht lesen lässt.
 */
export const keepPictures = (file: Uint8Array): Kept => {
  try {
    const { parts, links } = linkPlaceholders(file);
    const { metafiles, others } = pictureNames(file, false);
    const embedded = () =>
      changedEmbedded(file, (one) => {
        const plan = planInside(one);
        links.push(...(plan?.links ?? []));
        return plan?.make;
      });
    const all = {
      ...parts,
      ...unlessTooLarge(embedded),
      ...unlessTooLarge(() => placeholdersOf(file, metafiles)),
      ...unlessTooLarge(() => placeholdersOf(file, others)),
    };
    return { file: Object.keys(all).length === 0 ? file : withReplaced(file, all), links };
  } catch (error) {
    console.warn("The pictures of the file could not be looked through.", error);
    return { file, links: [] };
  }
};

/** Ob eins dieser Bilder ein Platzhalter ist; eine Vorschau ist keiner, denn sie zeigt das Bild. */
export const hasPlaceholder = (media: MediaFiles): boolean =>
  Object.values(media).some((picture) => {
    const behind = originalBehind(picture);
    return behind !== undefined && !isPreview(behind);
  });

/** Woher ein Original kommen darf: die Adressen der geöffneten Datei und ihre Bilder, von denen es Vorschauen gibt. */
export type Known = { links: ReadonlySet<string>; previews: Previews };

type Original = { kind: "link"; link: string } | { kind: PictureKind; bytes: Uint8Array };

/** Was an die Stelle dieses Bilds gehört, wenn es ein Platzhalter oder eine Vorschau ist; eine Adresse nur aus `links`. */
const originalOf = (picture: Uint8Array, { links, previews }: Known): Original | undefined => {
  const behind = originalBehind(picture);
  if (!behind) return undefined;
  const preview = previewOf(picture, previews);
  if (preview) return { kind: preview.kind, bytes: preview.original };
  const colon = behind.indexOf(":".charCodeAt(0));
  const kind = strFromU8(behind.subarray(0, Math.max(0, Math.min(colon, 8))));
  const bytes = behind.subarray(colon + 1);
  if (!isPlaceholderFor(picture, behind, metafileSize(bytes))) return undefined;
  if (kind === "link") {
    const link = strFromU8(bytes);
    return links.has(link) ? { kind, link } : undefined;
  }
  const rare = rareKind(`.${kind}`, bytes);
  return rare === kind ? { kind: rare, bytes } : undefined;
};

/** Jedes Bild mit einer dieser Kennungen als Verweis nach außen (ECMA-376 Teil 1, 20.1.8.13: `link` statt `embed`). */
const withLinkedBlips = (xml: string, ids: ReadonlySet<string>): string =>
  xml.replace(/<(?:\w+:)?blip\s[^<>]*>/g, (blip) =>
    ids.has(attribute(blip, "embed") ?? "") && attribute(blip, "link") === undefined
      ? blip.replace(/(\s(?:\w+:)?)embed(\s*=)/, "$1link$2")
      : blip,
  );

/** Was aus dem Ziel eines Platzhalters wird: eine Adresse, oder derselbe Name mit der Endung des Originals. */
type Place = { link: string } | { ending: PictureKind };

const withEnding = (path: string, ending: string) => path.replace(/[^./]*$/, ending);

/** Legt die Originale in die Datei und nennt je Platzhalter, wo sie jetzt liegen. */
const putBack = (parts: Unzipped, known: Known): Map<string, Place> => {
  const places = new Map<string, Place>();
  for (const [path, picture] of Object.entries(parts)) {
    const original = originalOf(picture, known);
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

/** Die Liste der Typen mit denen der Originale; x2t trägt von ihnen selbst nur WMF ein (core, OOXML/DocxFormat/ContentTypes.cpp). */
const withPictureTypes = (xml: string, paths: string[]): string => {
  const missing = Object.entries(PICTURE_TYPES).filter(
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
    return pointedOutside(relation, place.link);
  });
  return { xml: changed, linked };
};

const restoreIn = (parts: Unzipped, known: Known): void => {
  const places = putBack(parts, known);
  if (places.size === 0) return;
  for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
    const { xml, linked } = relatedTo(path, strFromU8(bytes), places);
    parts[path] = strToU8(xml);
    const owner = partOf(path);
    const part = parts[owner];
    if (part && linked.size > 0) parts[owner] = strToU8(withLinkedBlips(strFromU8(part), linked));
  }
  const types = parts[CONTENT_TYPES];
  if (types) parts[CONTENT_TYPES] = strToU8(withPictureTypes(strFromU8(types), Object.keys(parts)));
};

/** Wie in eine eingebettete Datei ihre Originale kommen, wenn darin ein Platzhalter liegt und nicht nur ein PNG wie er. */
const planRestoring = (file: Uint8Array, known: Known) => {
  const { found } = selectEntries(file, (name, beginning) => isMedia(name) && mayBePlaceholder(beginning()));
  if (!found.some(({ name, bytes }) => hasPlaceholder({ [name]: bytes() }))) return undefined;
  return () =>
    repacked(
      file,
      (parts) => restoreIn(parts, known),
      boundedUnzip(file, () => true, Number.POSITIVE_INFINITY),
    );
};

/**
 * Die Datei aus x2t mit den Originalen an der Stelle ihrer Platzhalter und Vorschauen. Eine Adresse kommt nur zurück,
 * wenn sie in `links` steht: Ein eingefügtes Bild könnte sonst eine mitbringen, und Word riefe sie beim Öffnen ab.
 */
export const restorePictures = (
  file: Uint8Array,
  links: ReadonlySet<string>,
  previews: Previews = new Map(),
): Uint8Array =>
  repacked(file, (parts) => {
    changeEmbedded(parts, (one) => planRestoring(one, { links, previews }));
    restoreIn(parts, { links, previews });
  });
