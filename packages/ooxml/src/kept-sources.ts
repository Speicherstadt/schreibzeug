import { strFromU8, strToU8 } from "fflate";
import { crc32 } from "./placeholder";
import { isExternal, isOfType, pointedOutside, RELATIONSHIP, relationsOf, retargeted } from "./relations";
import { repacked } from "./repack";
import { withReplaced } from "./replace";
import { attribute, partOf } from "./svg-fallbacks";
import { boundedUnzip } from "./unzip";

/*
 * Bei einer Tabelle, einem Film oder Ton, deren Datei woanders liegt, steht im Dokument nur die Adresse. x2t behält sie
 * nicht: Aus dem Film „https://…/ordner/film.mp4“ macht es beim Speichern „film.mp4“, aus der Tabelle schon beim Öffnen
 * eine Datei „maskFile.xlsx“, die es nicht gibt (gemessen an v9.3.2+4, #584). Deshalb hängt hier vor dem Öffnen eine
 * Kennung an, wo beide sie bis zum Speichern behalten: beim Film an der Adresse, bei der Tabelle am Namen des Programms
 * (`ProgID`). Beim Speichern kommt dafür die Adresse zurück, aber nur eine aus der geöffneten Datei.
 */

/** Die Adressen aus der geöffneten Datei nach ihrer Kennung, so geschrieben, wie sie im XML stehen. */
export type Sources = Map<string, string>;

const MEDIA = ["audio", "video", "media"];
const OBJECT = ["oleObject", "package"];
const isSource = (relation: string) => isExternal(relation) && isOfType(relation, [...MEDIA, ...OBJECT]);

/** „#schreibzeug-1-0a1b2c3d“, bei einer Verknüpfung, die sich beim Öffnen selbst aktualisiert, mit „a“ am Ende. */
const MARK = "#schreibzeug-";
const MARKED = /#schreibzeug-(\d+-[0-9a-f]{8})(a?)$/;

/** Ein Objekt in Word oder PowerPoint und dort dahinter, ob es verknüpft oder eingebettet ist (ECMA-376 Teil 1, 19.3.2.4). */
const OBJECTS = /(<(?:\w+:)?(?:OLEObject|oleObj)\s[^<>]*>)(\s*<(?:\w+:)?(?:link|embed)(?:\s[^<>]*)?\/>)?/g;

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Das Objekt mit einem anderen Namen seines Programms. */
const withProgram = (object: string, change: (name: string) => string) =>
  object.replace(
    /(\s(?:\w+:)?progid\s*=\s*)(?:"([^"]*)"|'([^']*)')/i,
    (_all, before: string, one?: string, other?: string) =>
      `${before}"${change(one ?? other ?? "").replaceAll('"', "&quot;")}"`,
  );

const program = (object: string) => attribute(object, "ProgID") ?? attribute(object, "progId") ?? "";

/** Die Datei, in der an jeder solchen Adresse oder ihrem Objekt eine Kennung hängt, und die Adressen dazu. */
export const keepSources = (file: Uint8Array): { file: Uint8Array; sources: Sources } => {
  const keys = new Map<string, string>();
  const keyOf = (address: string) => {
    const key = keys.get(address) ?? `${keys.size + 1}-${hex(crc32(strToU8(address)))}`;
    keys.set(address, key);
    return key;
  };
  try {
    const related = relationsOf(file).filter(([, xml]) => (xml.match(RELATIONSHIP) ?? []).some(isSource));
    if (related.length === 0) return { file, sources: new Map() };
    const parts: Record<string, Uint8Array> = {};
    /** Je Teil die Kennungen seiner Objekte, nach der Beziehung. */
    const objects = new Map<string, Map<string, string>>();
    for (const [path, xml] of related) {
      const ofPart = new Map<string, string>();
      const changed = xml.replace(RELATIONSHIP, (relation) => {
        const address = isSource(relation) && attribute(relation, "Target");
        if (!address) return relation;
        const key = keyOf(address);
        if (isOfType(relation, MEDIA)) return retargeted(relation, `${address}${MARK}${key}`);
        ofPart.set(attribute(relation, "Id") ?? "", key);
        return relation;
      });
      if (changed !== xml) parts[path] = strToU8(changed);
      if (ofPart.size > 0) objects.set(partOf(path), ofPart);
    }
    for (const [name, bytes] of Object.entries(boundedUnzip(file, (one) => objects.has(one))))
      parts[name] = strToU8(
        strFromU8(bytes).replace(OBJECTS, (all, object: string, how = "") => {
          const key = objects.get(name)?.get(attribute(object, "id") ?? "");
          if (!key) return all;
          const isAutomatic = /^(?:1|true|on|Always)$/.test(
            attribute(how, "updateAutomatic") ?? attribute(object, "UpdateMode") ?? "",
          );
          return withProgram(object, (old) => `${old}${MARK}${key}${isAutomatic ? "a" : ""}`) + how;
        }),
      );
    return {
      file: withReplaced(file, parts),
      sources: new Map([...keys].map(([address, key]) => [key, address])),
    };
  } catch (error) {
    console.warn("The linked files of the document could not be looked through.", error);
    return { file, sources: new Map() };
  }
};

/**
 * Ein Objekt wieder als Verknüpfung. In Word sagt es das Attribut `Type` (MS-OI29500, `OLEObject`), in PowerPoint das
 * Element dahinter; die Engine macht aus beidem „eingebettet“ (common/Drawings/Format/OleObject.js kennt nur das).
 */
const linked = (object: string, how: string, isAutomatic: boolean): string => {
  if (!/^<(?:\w+:)?OLEObject\s/.test(object))
    return (
      object +
      how.replace(/<p:embed(?:\s[^<>]*)?\/>/, `<p:link${isAutomatic ? ' updateAutomatic="1"' : ""}/>`)
    );
  const plain = object.replace(/\s(?:Type|UpdateMode)\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
  const mode = isAutomatic ? "Always" : "OnCall";
  return plain.replace(/\/?>$/, (end) => ` Type="Link" UpdateMode="${mode}"${end}`) + how;
};

/** Die Objekte eines Teils ohne Kennung, und die Adressen dazu nach ihrer Beziehung. */
const restoredObjects = (xml: string, sources: Sources) => {
  const addresses = new Map<string, string>();
  const restored = xml.replace(OBJECTS, (all, object: string, how = "") => {
    const [mark, key = "", automatic] = MARKED.exec(program(object)) ?? [];
    if (!mark) return all;
    const plain = withProgram(object, (name) => name.slice(0, -mark.length));
    const address = sources.get(key);
    if (address === undefined) return plain + how;
    addresses.set(attribute(object, "id") ?? "", address);
    return linked(plain, how, automatic === "a");
  });
  return { xml: restored, addresses };
};

/** Die Datei aus x2t mit den Adressen aus `sources` an der Stelle ihrer Kennungen. */
export const restoreSources = (file: Uint8Array, sources: Sources): Uint8Array =>
  repacked(file, (parts) => {
    for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".rels"))) {
      const xml = strFromU8(bytes);
      const owner = parts[partOf(path)];
      const holdsObjects = owner && (xml.match(RELATIONSHIP) ?? []).some((one) => isOfType(one, OBJECT));
      const objects = holdsObjects ? restoredObjects(strFromU8(owner), sources) : undefined;
      if (objects) parts[partOf(path)] = strToU8(objects.xml);
      const changed = xml.replace(RELATIONSHIP, (relation) => {
        const address = objects?.addresses.get(attribute(relation, "Id") ?? "");
        if (address !== undefined) return pointedOutside(relation, address);
        const target = attribute(relation, "Target") ?? "";
        const [mark, key = ""] = (isOfType(relation, MEDIA) && MARKED.exec(target)) || [];
        return mark ? retargeted(relation, sources.get(key) ?? target.slice(0, -mark.length)) : relation;
      });
      if (changed !== xml) parts[path] = strToU8(changed);
    }
  });
