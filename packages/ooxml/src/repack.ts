import { strToU8, type Unzipped, unzipSync, zipSync } from "fflate";

/**
 * Die Datei, nachdem `change` ihre Teile geändert hat; die übrigen und die Reihenfolge bleiben. Was sich kaum packen
 * ließ (Fotos) und unverändert ist, bleibt ungepackt, noch ein Versuch kostete Sekunden; nicht nach dem Namen, denn ein
 * Bild voller Nullen blähte die Datei auf das Tausendfache.
 */
export const repacked = (file: Uint8Array, change: (parts: Unzipped) => void): Uint8Array => {
  const dense = new Set<string>();
  const parts = unzipSync(file, {
    filter: ({ name, size, originalSize }) => {
      if (size > originalSize * 0.9) dense.add(name);
      return true;
    },
  });
  const photos = new Set([...dense].map((name) => parts[name]));
  change(parts);
  return zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, bytes]) => [name, photos.has(bytes) ? [bytes, { level: 0 }] : bytes]),
    ),
  );
};

/** Die Datei mit neuem Inhalt in den genannten Teilen, alle anderen und die Reihenfolge wie vorher. */
export const withParts = (file: Uint8Array, changed: Record<string, string>): Uint8Array =>
  repacked(file, (parts) => {
    for (const [name, xml] of Object.entries(changed)) parts[name] = strToU8(xml);
  });
