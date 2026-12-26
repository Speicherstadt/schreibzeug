import type { Unzipped } from "fflate";
import { MAX_RELATIONS, relationsSize } from "./relations";
import { boundedUnzip, MAX_UNZIPPED_BYTES, selectEntries, unzippedSize } from "./unzip";

/*
 * Eine .xlsx, .docx oder .pptx kann in einer anderen Datei liegen, etwa eine Tabelle in einem Brief. x2t liest sie beim
 * Öffnen mit und schreibt sie beim Speichern neu, also bricht es auch an ihren Bildern ab (#552).
 */

const ZIP_START = [0x50, 0x4b, 0x03, 0x04];
const isZip = (bytes: Uint8Array) => ZIP_START.every((byte, index) => bytes[index] === byte);
const isEmbedded = (name: string) => /(?:^|\/)embeddings\/[^/]+$/.test(name);

/** Ob sich an einer eingebetteten Datei etwas ändern muss, und dann, wie; ausgepackt wird sie erst beim Aufruf. */
type Plan = (file: Uint8Array) => (() => Uint8Array) | undefined;
/** `needsAll`: Passt eine nicht hinein, sieht niemand die übrigen mehr durch. */
type Limit = { relations: number; content: number; needsAll: boolean };
type Planned = { name: string; make: () => Uint8Array };

const orNothing = <T>(run: () => T): T | undefined => {
  try {
    return run();
  } catch (error) {
    console.warn("A file inside the document could not be read.", error);
    return undefined;
  }
};

/**
 * Was zu ändern ist. Jede Datei könnte sich weit aufblähen: Alle Beziehungen zusammen und alles in den Dateien, die
 * sich ändern, dürfen nur so viel sein wie bei einer. Was nicht mehr hineinpasst, kommt nicht vor.
 */
const plannedIn = (files: Unzipped, plan: Plan, limit: Limit): { planned: Planned[]; isAll: boolean } => {
  const planned: Planned[] = [];
  const { isAll } = Object.entries(files)
    .filter(([name, bytes]) => isEmbedded(name) && isZip(bytes))
    .reduce(
      (before, [name, bytes]) => {
        if (limit.needsAll && !before.isAll) return before;
        const relations = before.relations - (orNothing(() => relationsSize(bytes)) ?? 0);
        if (relations < 0) return before;
        const make = orNothing(() => plan(bytes));
        if (!make) return { relations, content: before.content, isAll: before.isAll };
        const content = before.content - unzippedSize(bytes);
        if (content < 0) return { relations, content: before.content, isAll: false };
        planned.push({ name, make });
        return { relations, content, isAll: before.isAll };
      },
      { relations: limit.relations, content: limit.content, isAll: true },
    );
  if (!isAll) console.warn("The files inside the document are too large to look through.");
  return { planned, isAll };
};

const made = (planned: Planned[]): Record<string, Uint8Array> =>
  Object.fromEntries(
    planned.flatMap(({ name, make }) => {
      const bytes = orNothing(make);
      return bytes ? [[name, bytes] as const] : [];
    }),
  );

/** Die eingebetteten Dateien eines Archivs, die `plan` ändert, nach ihrem Namen; keine, wenn sie zu groß sind. */
export const changedEmbedded = (file: Uint8Array, plan: Plan): Record<string, Uint8Array> => {
  const { found } = selectEntries(file, (name, beginning) => isEmbedded(name) && isZip(beginning()));
  if (found.length === 0) return {};
  const names = new Set(found.map(({ name }) => name));
  const { planned, isAll } = plannedIn(
    boundedUnzip(file, (name) => names.has(name)),
    plan,
    { relations: MAX_RELATIONS, content: MAX_UNZIPPED_BYTES, needsAll: true },
  );
  return isAll ? made(planned) : {};
};

/**
 * Dasselbe für ein Archiv, das schon ausgepackt ist. Es darf mehr sein: x2t schreibt manches länger, und kopierte
 * Objekte kommen dazu. Was hier nicht mehr hineinpasst, behielte seine Platzhalter.
 */
export const changeEmbedded = (parts: Unzipped, plan: Plan): void => {
  const limit = { relations: Number.POSITIVE_INFINITY, content: 3 * MAX_UNZIPPED_BYTES, needsAll: false };
  for (const [name, bytes] of Object.entries(made(plannedIn(parts, plan, limit).planned)))
    parts[name] = bytes.slice();
};
