import type { Unzipped } from "fflate";
import { boundedUnzip, MAX_UNZIPPED_BYTES, selectEntries } from "./unzip";

/*
 * Eine .xlsx, .docx oder .pptx kann in einer anderen Datei liegen, etwa eine Tabelle in einem Brief. x2t liest sie beim
 * Öffnen mit und schreibt sie beim Speichern neu, also bricht es auch an ihren Bildern ab (#552).
 */

const ZIP_START = [0x50, 0x4b, 0x03, 0x04];
const isZip = (bytes: Uint8Array) => ZIP_START.every((byte, index) => bytes[index] === byte);
const isEmbedded = (name: string) => /(?:^|\/)embeddings\/[^/]+$/.test(name);

/** Mehr sieht hier niemand durch: Jede davon könnte sich weit aufblähen. */
const MAX_FILES = 30;

/** Was `change` aus einer eingebetteten Datei macht; sie zusammen packen höchstens so viel aus wie eine Datei. */
type Change = (file: Uint8Array, limit: number) => Uint8Array;

const changedIn = (files: Unzipped, change: Change): Record<string, Uint8Array> => {
  const embedded = Object.entries(files).filter(([name, bytes]) => isEmbedded(name) && isZip(bytes));
  const limit = Math.floor(MAX_UNZIPPED_BYTES / Math.max(1, embedded.length));
  return Object.fromEntries(
    embedded
      .slice(0, MAX_FILES)
      .map(([name, bytes]) => [name, change(bytes, limit)] as const)
      .filter(([name, bytes]) => bytes !== files[name]),
  );
};

/** Die eingebetteten Dateien eines Archivs, die `change` ändert, nach ihrem Namen. */
export const changedEmbedded = (file: Uint8Array, change: Change): Record<string, Uint8Array> => {
  const { found } = selectEntries(file, (name, beginning) => isEmbedded(name) && isZip(beginning()));
  if (found.length === 0) return {};
  const names = new Set(found.map(({ name }) => name));
  return changedIn(
    boundedUnzip(file, (name) => names.has(name)),
    change,
  );
};

/** Dasselbe für ein Archiv, das schon ausgepackt ist. */
export const changeEmbedded = (parts: Unzipped, change: Change): void => {
  for (const [name, bytes] of Object.entries(changedIn(parts, change))) parts[name] = bytes.slice();
};
