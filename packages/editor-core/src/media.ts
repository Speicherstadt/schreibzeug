import type { MediaFiles } from "./converter";
import type { DocumentUrls, EngineWindow } from "./engine-types";

/** common/editorscommon.js DocumentUrls.mediaPrefix */
const MEDIA_PREFIX = "media/";

/**
 * Hands the images of a document to the engine: as blob URLs made in its frame, under the path the
 * document refers to them by ("media/image1.png"). The engine draws an image from the URL it finds
 * there (DocumentUrls.getImageUrl); the Document Server fills the same map from the `open` answer
 * (common/apiBase.js), which a session started without one keeps, since `init` only adds.
 */
export const provideMedia = (
  urls: DocumentUrls,
  media: MediaFiles,
  toUrl: (bytes: Uint8Array) => string,
): void => {
  const entries = Object.entries(media).map(([name, bytes]) => [`${MEDIA_PREFIX}${name}`, toUrl(bytes)]);
  if (entries.length > 0) urls.addUrls(Object.fromEntries(entries));
};

/**
 * Where images added while editing go: the server keeps them, and the engine loads them from a URL
 * every participant can reach, as with the Document Server's upload (common/editorscommon.js
 * UploadImageFiles: it answers `{"media/<name>": url}`, which goes into DocumentUrls).
 */
export type ImageStore = {
  /** Stores the image and answers the name it gets in the file and the absolute URL it loads from. */
  upload: (bytes: Uint8Array) => Promise<{ name: string; url: string }>;
};

/** Adds an image of the store to the document map, under the name it gets in the file. */
export const addImage = (urls: DocumentUrls, name: string, url: string): void =>
  urls.addUrls({ [`${MEDIA_PREFIX}${name}`]: url });

/** Throws what an answer that is not ok says: The app knows the server's errors and their words. */
export type ExpectReply = (reply: Response) => Promise<void>;

/** Runs a conversion with the document's images. */
export type WithMedia = <T>(convert: (media: MediaFiles) => Promise<T>) => Promise<T>;

/** Reads an image from its URL (a blob of the frame, or the server's) with the frame's own fetch. */
const readImage = async (win: Pick<EngineWindow, "fetch">, url: string, expectReply?: ExpectReply) => {
  const reply = await win.fetch(url);
  await expectReply?.(reply);
  if (!reply.ok) throw new Error(`HTTP ${reply.status}: ${url}`);
  return new Uint8Array(await reply.arrayBuffer());
};

/** Die Bilder, die der Server ausgibt (apps/server src/files/media.ts); gemessen: Ist eines leer, bricht x2t ab. */
const SERVER_IMAGE = /\.(png|jpe?g|gif|bmp)$/i;

/**
 * Hands the converter the images the document holds now, also ones added while editing, to put into
 * the Office file or the PDF. The engine's map also keeps the images that were taken out again, and
 * only x2t knows which ones the document still needs. So an image that does not load goes in empty:
 * x2t aborts on one it needs, and then the reason is why the image did not load, not x2t's own words.
 * It is not left out, because x2t drops a missing image without a word. That x2t aborts on an empty
 * image is what this build does; e2e/image-save.spec.ts notices if another one does not.
 *
 * In "media/" liegen auch eingebettete Objekte, Videos und Töne der Datei. Die schreibt x2t ohne ein Wort leer
 * in die Datei; lässt sich eines nicht lesen, wird deshalb gar nicht umgewandelt.
 */
export const withMediaOf =
  (urls: DocumentUrls, win: Pick<EngineWindow, "fetch">, expectReply?: ExpectReply): WithMedia =>
  async (convert) => {
    const images = Object.entries(urls.getUrls()).filter(([path]) => path.startsWith(MEDIA_PREFIX));
    const refusals: unknown[] = [];
    const files = await Promise.all(
      images.map(async ([path, url]) => {
        const bytes = await readImage(win, url, expectReply).catch((error: unknown) => {
          if (!SERVER_IMAGE.test(path)) throw error;
          refusals.push(error);
          return new Uint8Array(0);
        });
        return [path.slice(MEDIA_PREFIX.length), bytes] as const;
      }),
    );
    try {
      return await convert(Object.fromEntries(files));
    } catch (error) {
      throw refusals.length > 0 ? refusals[0] : error;
    }
  };
