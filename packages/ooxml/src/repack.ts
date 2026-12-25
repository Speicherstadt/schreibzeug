import { strToU8, unzipSync, type Zippable, zipSync } from "fflate";

/**
 * Alle Teile zum Packen. Was sich kaum packen ließ (Fotos), bleibt ungepackt, noch ein Versuch kostete
 * Sekunden; nicht nach dem Namen, denn ein Bild voller Nullen blähte die Datei auf das Tausendfache.
 */
const packable = (file: Uint8Array): Zippable => {
  const dense = new Set<string>();
  const parts = unzipSync(file, {
    filter: ({ name, size, originalSize }) => {
      if (size > originalSize * 0.9) dense.add(name);
      return true;
    },
  });
  return Object.fromEntries(
    Object.entries(parts).map(([name, bytes]) => [name, dense.has(name) ? [bytes, { level: 0 }] : bytes]),
  );
};

/** Die Datei mit neuem Inhalt in den genannten Teilen, alle anderen und die Reihenfolge wie vorher. */
export const withParts = (file: Uint8Array, parts: Record<string, string>): Uint8Array =>
  zipSync({
    ...packable(file),
    ...Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
  });
