import { standInFor, withOriginalPictures } from "@schreibzeug/ooxml";

type MediaFiles = Record<string, Uint8Array>;

/** Längste Seite eines Ersatzbilds: 150 dpi auf 17 cm, der Textbreite einer A4-Seite. */
const LONGEST_SIDE = 1000;

const pngOf = async (canvas: HTMLCanvasElement): Promise<Uint8Array> => {
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("The browser made no PNG.");
  return new Uint8Array(await png.arrayBuffer());
};

const canvasOf = (width: number, height: number) =>
  Object.assign(document.createElement("canvas"), { width, height });

const drawn = async (svg: Uint8Array): Promise<Uint8Array> => {
  // Als Bild geladen führt der Browser in einem SVG nichts aus und lädt nichts nach.
  const url = URL.createObjectURL(new Blob([svg as BlobPart], { type: "image/svg+xml" }));
  try {
    const image = Object.assign(new Image(), { src: url });
    await image.decode();
    const scale = LONGEST_SIDE / Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = canvasOf(
      Math.max(1, Math.round(image.naturalWidth * scale)),
      Math.max(1, Math.round(image.naturalHeight * scale)),
    );
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await pngOf(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/**
 * Ob x2t dieses SVG beim Öffnen aus einem EMF oder WMF gemacht hat; das liegt dann daneben („display2image1.emf“).
 * Dafür gibt es keinen Ersatz, das Speichern scheitert weiter: An einem EMF stürzt x2t auch beim Öffnen ab, je nach
 * Datei (#528). Mit jedem Speichern entsteht eine neue, und die ginge womöglich nie wieder auf.
 */
const isFromMetafile = (name: string, media: MediaFiles) =>
  ["emf", "wmf"].some((extension) => name.replace(/svg$/, extension) in media);

/**
 * Die Bilder eines Dokuments, wie x2t sie zum Speichern bekommt, und was danach die Originale in die Datei zurücklegt
 * (@schreibzeug/ooxml svg-pictures.ts sagt, warum). Das Ersatzbild ist das, was Programme ohne SVG zeigen; kann der
 * Browser das SVG nicht lesen, ist es leer. Null, wenn kein SVG dabei ist.
 */
export const withStandIns = async (media: MediaFiles) => {
  // Ein leeres hat nicht geladen; daran soll x2t abbrechen (packages/editor-core/src/media.ts withMediaOf).
  const names = Object.keys(media).filter(
    (name) => name.endsWith(".svg") && media[name]?.length && !isFromMetafile(name, media),
  );
  if (names.length === 0) return null;
  const standIns: MediaFiles = {};
  // Nacheinander: Jede Zeichenfläche braucht bis zu 4 MB.
  for (const name of names) {
    const png = await drawn(media[name] ?? new Uint8Array()).catch(() => pngOf(canvasOf(1, 1)));
    standIns[name] = standInFor(name, png);
  }
  return {
    media: { ...media, ...standIns },
    restore: (file: Uint8Array) => withOriginalPictures(file, media),
  };
};
