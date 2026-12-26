import type { FontFile } from "./converter";
import type { DocumentUrls, FontLoader, PrintPage } from "./engine-types";

/**
 * The key the engine's web fonts are obfuscated with over their first 32 bytes; the engine undoes
 * it when it loads a font (common/Drawings/Externals.js, `guidOdttf`). x2t needs the plain font.
 */
const ODTTF_KEY = [
  0xa0, 0x66, 0xd6, 0x20, 0x14, 0x96, 0x47, 0xfa, 0x95, 0x69, 0xb8, 0x50, 0xb0, 0x41, 0x49, 0x48,
];

export const decodeWebFont = (bytes: Uint8Array): Uint8Array => {
  const plain = bytes.slice();
  for (let i = 0; i < Math.min(32, plain.length); i += 1)
    plain[i] = (plain[i] ?? 0) ^ (ODTTF_KEY[i % 16] ?? 0);
  return plain;
};

/**
 * The font files the document has drawn with: the ones the engine loaded (common/Drawings/
 * Externals.js CFontFileLoader, Status 0), not those it gave up (engine-errors.ts). Exactly these end up in
 * a PDF of it.
 */
export const loadedFontFiles = (loader: Pick<FontLoader, "fontFiles">): string[] =>
  loader.fontFiles
    .filter((file) => file.Status === 0)
    .map((file) => file.Id)
    // The PDF editor lists the fonts a PDF embeds too ("Embedded: Helvetica"); they have no file.
    .filter((id) => !id.includes(":"));

/**
 * Fetches the loaded fonts from where the engine got them (common/GlobalLoaders.js
 * `fontFilesPath`, relative to the frame's page), decoded for x2t. The browser has them cached.
 */
export const fontsForPdf = async (
  loader: Pick<FontLoader, "fontFiles" | "fontFilesPath">,
  base: string,
  fetchFont: (url: string) => Promise<ArrayBuffer>,
): Promise<FontFile[]> =>
  Promise.all(
    loadedFontFiles(loader).map(async (name) => ({
      name,
      bytes: decodeWebFont(
        new Uint8Array(await fetchFont(new URL(`${loader.fontFilesPath}${name}`, base).href)),
      ),
    })),
  );

/**
 * In den Druckbefehlen heißt ein Bild wie in der Datei („media/image1.png“), und unter diesem Namen liegt
 * es neben x2t. Zu einer Adresse, die mit „blob:“ beginnt, fragt die Engine aber eine eigene Liste
 * (common/Drawings/Metafile.js `put_brushTexture` und `drawImage`, common/libfont/engine.js
 * `getImageBase64`). Die Bilder der geöffneten Datei haben solche Adressen (media.ts createMediaUrls) und
 * stehen dort nicht: Im PDF blieb die Fläche schwarz. `drawImage`, das Bilder als Aufzählungszeichen
 * zeichnet, lässt für sie außerdem den Code des Befehls weg. Hier bekommen beide gleich den Namen;
 * `drawImage` schreibt ihn, wie er ist, wenn das letzte Argument `true` ist.
 *
 * Ein Bild ohne Namen bleibt eine schwarze Fläche; als Aufzählungszeichen fehlt es, weil x2t nach einem
 * Befehl ohne Code nichts mehr liest. Unter dem Namen eines SVG darf keins liegen, x2t stürzt beim Zeichnen
 * daran ab; `renderPdf` der App legt dort ein PNG oder JPEG hin.
 *
 * `draw` zeichnet die Seiten; danach ist die Engine wieder, wie sie war.
 */
export const namePicturesInCommands = <T>(
  { prototype: page }: { prototype: PrintPage },
  urls: Pick<DocumentUrls, "getLocal">,
  draw: () => T,
): T => {
  const { put_brushTexture, drawImage } = page;
  const nameOf = (url: string) => (url.startsWith("blob:") ? urls.getLocal(url) : undefined) ?? url;
  page.put_brushTexture = function (url, mode) {
    put_brushTexture.call(this, nameOf(url), mode);
  };
  page.drawImage = function (url, x, y, width, height, asIs) {
    const name = nameOf(url);
    if (name.startsWith("blob:")) return;
    drawImage.call(this, name, x, y, width, height, name === url ? asIs : true);
  };
  try {
    return draw();
  } finally {
    Object.assign(page, { put_brushTexture, drawImage });
  }
};
