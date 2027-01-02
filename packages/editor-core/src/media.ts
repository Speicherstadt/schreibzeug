import type { MediaFiles } from "./converter";
import type { CommonEventArgs, DocumentUrls, EngineApiBase, EngineWindow } from "./engine-types";

/** common/editorscommon.js DocumentUrls.mediaPrefix */
const MEDIA_PREFIX = "media/";

/** The blob URLs of the last closed document that had images, and which session of the app it was in. */
const lastClosed = { urls: [] as string[], session: 0 };

const revoke = (urls: string[]): void => {
  for (const url of urls) URL.revokeObjectURL(url);
};

/**
 * Frees the images kept for pasting, because whoever signs in next in this tab must not get them.
 * A document that is still open frees its own as it closes.
 */
export const forgetCopiedImages = (): void => {
  lastClosed.session += 1;
  revoke(lastClosed.urls.splice(0));
};

/**
 * Hands the images of a document to the engine: as blob URLs, under the path the document refers to
 * them by ("media/image1.png"). The engine draws an image from the URL it finds there
 * (DocumentUrls.getImageUrl); the Document Server fills the same map from the `open` answer
 * (common/apiBase.js), which a session started without one keeps, since `init` only adds.
 *
 * The URLs belong to the app's window, not to the frame's, and `release` keeps them until the next
 * document with images closes: copied content refers to its images by these URLs, and someone who
 * copies, closes the document and opens another one can still paste them (pasted-images.ts), until
 * they sign out (`forgetCopiedImages`).
 */
export const createMediaUrls = (urls: DocumentUrls) => {
  const own: string[] = [];
  const { session } = lastClosed;
  return {
    provide: (media: MediaFiles): void => {
      for (const [name, bytes] of Object.entries(media)) {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
        own.push(url);
        addImage(urls, name, url);
      }
    },
    release: (): void => {
      const closed = own.splice(0);
      if (session !== lastClosed.session) revoke(closed);
      else if (closed.length > 0) revoke(lastClosed.urls.splice(0, lastClosed.urls.length, ...closed));
    },
  };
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

/**
 * The pictures of the designs the presentation editor ships with, as far as the engine has loaded them, by the name it
 * gives them in the document ("theme5/media/image1.jpg": common/Shapes/Serialize.js IsThemeLoader). They never go into
 * DocumentUrls, except on the screen of someone who got the design from another person (CollaborativeEditingBase.js
 * CollectImagesFromChanges). A design tried and taken back is among them; x2t only takes what the document names.
 */
export const themePictures = ({
  ThemeLoader,
  ImageLoader,
}: Pick<EngineApiBase<CommonEventArgs>, "ThemeLoader" | "ImageLoader">): Record<string, string> => {
  const base = ThemeLoader?.ThemesUrlAbs;
  if (!base || !ImageLoader) return {};
  return Object.fromEntries(
    Object.keys(ImageLoader.map_image_index)
      .filter((url) => url.startsWith(base))
      .map((url) => [url.slice(base.length), url]),
  );
};

/** Throws why there is no answer, or what one that is not ok says: The app has the words for both. */
export type ExpectReply = (reply: Promise<Response>) => Promise<void>;

/**
 * Runs a conversion with the document's images. If it fails although every image loaded, `again` gets a try;
 * if that fails too, the first error counts.
 */
export type WithMedia = <T>(
  convert: (media: MediaFiles) => Promise<T>,
  again?: (media: MediaFiles) => Promise<T>,
) => Promise<T>;

/** Reads an image or a font from its URL (a blob of the frame, or the server's) with the frame's own fetch. */
export const readFile = async (win: Pick<EngineWindow, "fetch">, url: string, expectReply?: ExpectReply) => {
  const asked = win.fetch(url).catch((cause: unknown) => {
    // A blob is in this browser, so the server has no part in it.
    throw url.startsWith("blob:") ? new Error("The image is no longer in the browser.", { cause }) : cause;
  });
  await expectReply?.(asked);
  const reply = await asked;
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
 *
 * `ofThemes` nennt die Bilder der mitgelieferten Designs (`themePictures`), bei jedem Aufruf neu.
 */
export const withMediaOf =
  (
    urls: DocumentUrls,
    win: Pick<EngineWindow, "fetch">,
    expectReply?: ExpectReply,
    ofThemes: () => Record<string, string> = () => ({}),
  ): WithMedia =>
  async (convert, again) => {
    const ofDocument = Object.entries(urls.getUrls())
      .filter(([path]) => path.startsWith(MEDIA_PREFIX))
      .map(([path, url]) => [path.slice(MEDIA_PREFIX.length), url] as const);
    const images = [...ofDocument, ...Object.entries(ofThemes())];
    const refusals: unknown[] = [];
    const files = await Promise.all(
      images.map(async ([name, url]) => {
        const bytes = await readFile(win, url, expectReply).catch((error: unknown) => {
          if (!SERVER_IMAGE.test(name)) throw error;
          refusals.push(error);
          return new Uint8Array(0);
        });
        return [name, bytes] as const;
      }),
    );
    const media = Object.fromEntries(files);
    try {
      return await convert(media);
    } catch (error) {
      if (refusals.length > 0) throw refusals[0];
      if (!again) throw error;
      return await again(media).catch(() => {
        throw error;
      });
    }
  };
