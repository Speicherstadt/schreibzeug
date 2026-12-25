import { strFromU8 } from "fflate";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/**
 * Die Datei für den Editor, die Teile nach `isPart` durch `change` geändert; dieselben Bytes, wenn sich nichts
 * ändert, sie nicht lesbar oder ausgepackt zu groß ist: Lieber mit weniger geöffnet als gar nicht.
 */
export const withPreparedParts = (
  file: Uint8Array,
  isPart: (name: string) => boolean,
  change: (xml: string, name: string) => string,
): Uint8Array => {
  try {
    const changed = Object.entries(boundedUnzip(file, isPart)).flatMap(([name, bytes]) => {
      const xml = strFromU8(bytes);
      const prepared = change(xml, name);
      return prepared === xml ? [] : [[name, prepared]];
    });
    if (changed.length === 0) return file;
    // Die Datei kann von Fremden kommen: Ausgepackt darf sie nicht zu groß sein.
    return withParts(file, Object.fromEntries(changed), boundedUnzip(file));
  } catch (error) {
    console.warn("The file could not be prepared for the editor.", error);
    return file;
  }
};
