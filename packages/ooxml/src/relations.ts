import { strFromU8 } from "fflate";
import { attribute } from "./svg-fallbacks";
import { boundedUnzip, unzippedSize } from "./unzip";

/* Die Beziehungen einer Office-Datei (ECMA-376 Teil 2, 6.5): wohin ihre Teile zeigen, in die Datei oder nach außen. */

export const RELATIONSHIP = /<(?:\w+:)?Relationship\s[^<>]*>/g;

/** Mehr Text als das hat keine echte Datei an Beziehungen; eine präparierte hielte den Tab an. */
export const MAX_RELATIONS = 8 * 1024 * 1024;

const isRelations = (name: string) => name.endsWith(".rels");
export const relationsSize = (file: Uint8Array): number => unzippedSize(file, isRelations);

/** Alle Listen von Beziehungen in der Datei; keine, wenn es zu viel Text ist. */
export const relationsOf = (file: Uint8Array): [path: string, xml: string][] => {
  if (relationsSize(file) > MAX_RELATIONS) return [];
  return Object.entries(boundedUnzip(file, isRelations)).map(([path, bytes]) => [path, strFromU8(bytes)]);
};

export const isExternal = (relation: string) => attribute(relation, "TargetMode") === "External";

/** Ob die Beziehung von dieser Art ist, nach dem Ende ihres Typs („image“). */
export const isOfType = (relation: string, types: readonly string[]) => {
  const [, type = ""] = /\/relationships\/([^/]*)$/.exec(attribute(relation, "Type") ?? "") ?? [];
  return types.includes(type);
};

/** Die Beziehung mit anderem Ziel; `target` ist schon so geschrieben, wie es im XML steht. */
export const retargeted = (relation: string, target: string) =>
  relation.replace(
    /(\sTarget\s*=\s*)(?:"[^"]*"|'[^']*')/,
    (_all, before: string) => `${before}"${target.replaceAll('"', "&quot;")}"`,
  );

/** Die Beziehung, die jetzt nach außen auf diese Adresse zeigt. */
export const pointedOutside = (relation: string, address: string) => {
  const changed = retargeted(relation, address);
  return isExternal(changed) ? changed : changed.replace(/\/?>$/, (end) => ` TargetMode="External"${end}`);
};
