import { strToU8, type Unzipped, unzipSync, zipSync } from "fflate";

/** Teile, die sich kaum packen ließen (Fotos); nur das Verzeichnis lesen, nichts auspacken. */
const denseIn = (file: Uint8Array): string[] => {
  const dense: string[] = [];
  unzipSync(file, {
    filter: ({ name, size, originalSize }) => {
      if (size > originalSize * 0.9) dense.push(name);
      return false;
    },
  });
  return dense;
};

/**
 * Die Datei, nachdem `change` ihre Teile geändert hat; die übrigen und die Reihenfolge bleiben. Was sich kaum packen
 * ließ und unverändert ist, bleibt ungepackt, noch ein Versuch kostete Sekunden; nicht nach dem Namen, denn ein Bild
 * voller Nullen blähte die Datei auf das Tausendfache. Kommt die Datei von Fremden, übergibt der Aufrufer sie ausgepackt
 * (`boundedUnzip`): `unzipSync` kennt keine Grenze.
 */
export const repacked = (
  file: Uint8Array,
  change: (parts: Unzipped) => void,
  unzipped: Unzipped = unzipSync(file),
): Uint8Array => {
  const parts = { ...unzipped };
  const photos = new Set(denseIn(file).map((name) => parts[name]));
  change(parts);
  return zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, bytes]) => [name, photos.has(bytes) ? [bytes, { level: 0 }] : bytes]),
    ),
  );
};

/** Die Datei mit neuem Inhalt in den genannten Teilen, alle anderen und die Reihenfolge wie vorher. */
export const withParts = (
  file: Uint8Array,
  changed: Record<string, string>,
  unzipped?: Unzipped,
): Uint8Array =>
  repacked(
    file,
    (parts) => {
      for (const [name, xml] of Object.entries(changed)) parts[name] = strToU8(xml);
    },
    unzipped,
  );
