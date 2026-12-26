import { rareKind } from "./picture-formats";
import { isExternal, isOfType, RELATIONSHIP, relationsOf } from "./relations";
import { targetsOf } from "./svg-fallbacks";
import { selectEntries } from "./unzip";

/** Die Teile, auf die eine Beziehung als Bild zeigt; im selben Ordner liegen auch Töne und Filme. */
const pictureTargets = (file: Uint8Array): Set<string> =>
  new Set(
    relationsOf(file).flatMap(([path, xml]) => {
      const pictures = (xml.match(RELATIONSHIP) ?? []).filter(
        (relation) => isOfType(relation, ["image"]) && !isExternal(relation),
      );
      return [...targetsOf(path, pictures.join("")).values()];
    }),
  );

/** Die Namen der Bilder, die x2t nicht unverändert durchreicht und die `isWanted` nach ihrem Anfang will. */
export const rarePictures = (file: Uint8Array, isWanted: (beginning: Uint8Array) => boolean): Set<string> => {
  const { found } = selectEntries(file, (name, beginning) => {
    if (!/(?:^|\/)media\/[^/]+$/.test(name)) return false;
    const bytes = beginning();
    return isWanted(bytes) && rareKind(name, bytes) !== undefined;
  });
  if (found.length === 0) return new Set();
  const pictures = pictureTargets(file);
  return new Set(found.map(({ name }) => name).filter((name) => pictures.has(name)));
};
