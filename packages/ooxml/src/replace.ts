import { type Zippable, zipSync } from "fflate";
import { entriesStartingWith, selectEntries } from "./unzip";

const concat = (parts: Uint8Array[]): Uint8Array => {
  const whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((at, part) => {
    whole.set(part, at);
    return at + part.length;
  }, 0);
  return whole;
};

/** Ein Kopf im Verzeichnis, dessen Eintrag um so viel weiter hinten liegt (APPNOTE 4.3.12). */
const moved = (header: Uint8Array, by: number): Uint8Array => {
  const copy = header.slice();
  const view = new DataView(copy.buffer);
  view.setUint32(42, view.getUint32(42, true) + by, true);
  return copy;
};

/** Das Ende eines Verzeichnisses (APPNOTE 4.3.16). Mehr Einträge oder Bytes gingen nur mit Zip64. */
const endOf = (count: number, size: number, offset: number): Uint8Array => {
  if (count >= 0xffff || offset + size >= 0xffffffff)
    throw new Error("Too large for an archive without Zip64.");
  const view = new DataView(new ArrayBuffer(22));
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return new Uint8Array(view.buffer);
};

/**
 * Das Archiv mit den Teilen in `added`, von den alten nur die in `kept`. Die bleiben gepackt, wie sie sind, sonst
 * hielte ein großes Dokument die Oberfläche lange an: Die neuen kommen dahinter, ungepackt, und ein neues Verzeichnis
 * nennt sie statt der alten.
 */
const withAdded = (
  archive: Uint8Array,
  kept: Uint8Array[],
  offset: number,
  added: Record<string, Uint8Array>,
): Uint8Array => {
  const fresh = zipSync(
    Object.fromEntries(
      Object.entries(added).map(([path, bytes]): [string, Zippable[string]] => [path, [bytes, { level: 0 }]]),
    ),
  );
  const { found: news, offset: freshOffset } = entriesStartingWith(fresh, new Uint8Array(0));
  const directory = concat([...kept, ...news.map(({ header }) => moved(header, offset))]);
  return concat([
    archive.subarray(0, offset),
    fresh.subarray(0, freshOffset),
    directory,
    endOf(kept.length + news.length, directory.length, offset + freshOffset),
  ]);
};

/** Das Archiv mit diesen Teilen, neu oder statt der gleichnamigen (Namen wie bei `boundedUnzip`). */
export const withReplaced = (archive: Uint8Array, parts: Record<string, Uint8Array>): Uint8Array => {
  const { found, others, offset } = selectEntries(archive, (name) => Object.hasOwn(parts, name));
  const paths = new Map(found.map(({ name, path }) => [name, path]));
  const added = Object.entries(parts).map(([name, bytes]) => [paths.get(name) ?? name, bytes] as const);
  return withAdded(archive, others, offset, Object.fromEntries(added));
};

/**
 * Das Archiv, in dem jeder Teil, der mit diesen Bytes beginnt, durch das ersetzt ist, was `replace` daraus
 * macht; bei null bleibt er. Ändert sich nichts, kommen dieselben Bytes zurück. Einer nach dem anderen, denn
 * jeder kann sehr groß sein.
 */
export const replaceStartingWith = async (
  archive: Uint8Array,
  start: Uint8Array,
  replace: (bytes: () => Uint8Array) => Promise<Uint8Array | null>,
): Promise<Uint8Array> => {
  const { found, others, offset } = entriesStartingWith(archive, start);
  const added: Record<string, Uint8Array> = {};
  const kept = [...others];
  for (const { path, header, bytes } of found) {
    const replaced = await replace(bytes);
    if (replaced) added[path] = replaced;
    else kept.push(header);
  }
  return Object.keys(added).length === 0 ? archive : withAdded(archive, kept, offset, added);
};
