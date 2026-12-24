import type { MediaFiles } from "./converter";
import type { DocumentUrls } from "./engine-types";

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
 * The images the document holds now, also ones added while editing, for the converter to put into
 * the Office file or the PDF.
 */
export const collectMedia = async (
  urls: DocumentUrls,
  fetchBytes: (url: string) => Promise<ArrayBuffer>,
): Promise<MediaFiles> => {
  const images = Object.entries(urls.getUrls()).filter(([path]) => path.startsWith(MEDIA_PREFIX));
  const files = await Promise.all(
    images.map(
      async ([path, url]) =>
        [path.slice(MEDIA_PREFIX.length), new Uint8Array(await fetchBytes(url))] as const,
    ),
  );
  return Object.fromEntries(files);
};
