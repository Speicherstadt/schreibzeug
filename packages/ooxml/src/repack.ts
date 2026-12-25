import { strToU8, type Unzipped, unzipSync, type Zippable, zipSync } from "fflate";

/**
 * Alle Teile zum Packen. Was sich kaum packen ließ (Fotos), bleibt ungepackt, noch ein Versuch kostete
 * Sekunden; nicht nach dem Namen, denn ein Bild voller Nullen blähte die Datei auf das Tausendfache.
 */
const packable = (file: Uint8Array, parts: Unzipped): Zippable => {
  const dense = new Set<string>();
  // Nur das Verzeichnis lesen, nichts auspacken.
  unzipSync(file, {
    filter: ({ name, size, originalSize }) => {
      if (size > originalSize * 0.9) dense.add(name);
      return false;
    },
  });
  return Object.fromEntries(
    Object.entries(parts).map(([name, bytes]) => [name, dense.has(name) ? [bytes, { level: 0 }] : bytes]),
  );
};

/**
 * Die Datei mit neuem Inhalt in den genannten Teilen, alle anderen und die Reihenfolge wie vorher. Kommt sie
 * von Fremden, übergibt der Aufrufer sie ausgepackt (`boundedUnzip`): `unzipSync` kennt keine Grenze.
 */
export const withParts = (
  file: Uint8Array,
  parts: Record<string, string>,
  unzipped: Unzipped = unzipSync(file),
): Uint8Array =>
  zipSync({
    ...packable(file, unzipped),
    ...Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
  });
