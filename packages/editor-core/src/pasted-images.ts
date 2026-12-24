import type { CommonEventArgs, EngineApiBase, EngineWindow, PastedImage } from "./engine-types";
import { addImage, type ImageStore } from "./media";

/**
 * Die Bilder in eingefügtem und hineingezogenem Inhalt. Die Engine sperrt sich, schickt ihre Adressen
 * an den Document Server und wartet ohne Zeitgrenze auf dessen Antwort (common/wordcopypaste.js
 * `sendImgUrls`); eine hineingezogene Datei lädt sie selbst dorthin (common/editorscommon.js
 * `UploadImageFiles`). Beides beantwortet hier der Browser: Er liest das Bild und legt es in denselben
 * Speicher wie „Bild …“. Keine Adresse geht an den Server, also kann ihn niemand irgendwohin schicken.
 */

/**
 * Warum ein Bild fehlt: Es liegt auf einer fremden Seite, das andere Dokument gibt es nicht mehr her,
 * die Datei ist kein Bild oder zu groß, oder der Speicher hat es nicht genommen.
 */
export type MissingImage =
  | { reason: "foreign" | "unreadable" | "unsupported" | "tooLarge" }
  | { reason: "failed"; error: unknown };

/** So lange darf ein Einfügen dauern; solange nimmt das Dokument keine Eingabe an. */
export const PASTE_TIMEOUT_MS = 30_000;

/** common/errorCodes.js `c_oAscError.ID`, soweit es um Bilder geht. */
const ENGINE_ERROR = { none: 0, imageSize: -9, imageType: -10, imageUrl: -13 };

type StoredImage = Awaited<ReturnType<ImageStore["upload"]>>;
type Outcome = { image: StoredImage } | { missing: MissingImage };

/** Wo der Server die Bilder einer Datei ausliefert (apps/server src/files/routes.ts). */
const STORED_IMAGE = /\/api\/files\/[^/]+\/media\/[^/]+$/;

/**
 * Steht in kopierten Schreibzeug-Inhalten für ein Bild, das fehlt: ein graues Feld mit Kreuz (48 × 36,
 * PNG). Ohne Bild unter dem Namen schriebe x2t einen Verweis auf eine Datei, die es nicht gibt.
 */
const PLACEHOLDER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAkAQMAAAD1iytJAAAABlBMVEX09PWhoap+zQLBAAAAdklEQVR42k3PwQnDMAyF4d8E3BxScDfJSO4mgkDoOBkh2SSbtJL8DtXlA2NJT3yzuPF6cARPPsGLPXizBRdmUArWoTorLM4MzanQnQlOBysEvSbrkswtqT0p9o8e9UUNah/DNFqLtFYhFGkEVFyF1yk6TGeOo3/JFCnp0rsn+AAAAABJRU5ErkJggg==";
const PLACEHOLDER_NAME = "missing-picture.png";

/** Was die Engine zu einem Bild bekommt, das schon aus dem eingefügten HTML genommen ist. */
const LEFT_OUT: PastedImage = { url: "error", path: "" };

const answerFor = ({ name, url }: StoredImage): PastedImage => ({ url, path: `media/${name}` });

/** Eine Zeitgrenze für alles, was ein Einfügen liest und speichert. */
const startDeadline = () => {
  const controller = new AbortController();
  const { signal } = controller;
  const late = new Error("Storing the pictures took too long.");
  const timer = setTimeout(() => controller.abort(late), PASTE_TIMEOUT_MS);
  return {
    inTime: <T>(work: Promise<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason));
        work.then(resolve, reject);
      }),
    end: () => clearTimeout(timer),
  };
};

/** Die Bytes einer `data:`-Adresse, hier gelesen: Die Content-Security-Policy lässt kein fetch darauf zu. */
const decodeDataUrl = (url: string): Uint8Array => {
  const comma = url.indexOf(",");
  const body = decodeURIComponent(url.slice(comma + 1));
  if (!url.slice(0, comma).endsWith(";base64")) return new TextEncoder().encode(body);
  return Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
};

/** Ob dort ein Bild eines Schreibzeug-Dokuments liegt: auf diesem Server oder in einem offenen Tab. */
const isOwnImage = (win: EngineWindow, url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { origin, protocol, pathname } = new URL(url);
  return origin === win.location.origin && (protocol === "blob:" || STORED_IMAGE.test(pathname));
};

const readImage = async (win: EngineWindow, url: string): Promise<Uint8Array> => {
  const reply = await win.fetch(url);
  if (!reply.ok) throw new Error(`The picture answered ${reply.status}.`);
  return new Uint8Array(await reply.arrayBuffer());
};

/**
 * Nimmt ein fehlendes Bild aus dem HTML, das die Engine gerade einfügt: im Rahmen für die
 * Zwischenablage (common/clipboard_base.js `CommonIframe_PasteStart`) oder, hineingezogen, in einem
 * `<div>` (common/apiBase_plugins.js `_pluginMethod_PasteHtml`). Die Tabelle behielte es sonst unter
 * der fremden Adresse, egal was die Antwort sagt (cell/view/WorksheetView.js `_doPaste`). Sagt, ob es
 * dort stand.
 */
const removeFromHtml = ({ document }: EngineWindow, url: string): boolean => {
  const roots: Array<ParentNode | null | undefined> = [
    document.querySelector<HTMLIFrameElement>("#asc_pasteFrame")?.contentDocument,
    document.querySelector("#pmpastehtml"),
  ];
  const found = roots
    .flatMap((root) => [...(root?.querySelectorAll("img") ?? [])])
    .filter((image) => image.src === url || image.getAttribute("src") === url);
  for (const image of found) image.remove();
  return found.length > 0;
};

export type ImageIntake = {
  win: EngineWindow;
  api: EngineApiBase<CommonEventArgs>;
  images: ImageStore | undefined;
  onMissing: (missing: MissingImage[]) => void;
};

/** Liest und speichert die Bilder eines Einfügens; was fehlt, geht an `onMissing`. */
const createIntake = ({ win, images, onMissing }: ImageIntake) => {
  const urls = win.AscCommon.g_oDocumentUrls;
  const { inTime, end } = startDeadline();

  const store = async (bytes: Uint8Array): Promise<Outcome> => {
    try {
      if (!images) throw new Error("This document keeps no pictures.");
      const image = await inTime(images.upload(bytes));
      addImage(urls, image.name, image.url);
      return { image };
    } catch (error) {
      return { missing: { reason: "failed", error } };
    }
  };
  const read = async (work: Promise<Uint8Array>): Promise<Outcome> => {
    const bytes = await inTime(work).catch(() => null);
    return bytes ? store(bytes) : { missing: { reason: "unreadable" } };
  };
  const take = async (url: string): Promise<Outcome> => {
    if (url.startsWith("data:")) return read((async () => decodeDataUrl(url))());
    if (isOwnImage(win, url)) return read(readImage(win, url));
    return { missing: { reason: "foreign" } };
  };
  /** Für alle gespeichert, sonst wenigstens hier vorhanden, damit die Datei gültig bleibt. */
  const placeholder = async (): Promise<PastedImage> => {
    const stored = await store(decodeDataUrl(PLACEHOLDER));
    if ("image" in stored) return answerFor(stored.image);
    const url = URL.createObjectURL(new Blob([decodeDataUrl(PLACEHOLDER) as BlobPart]));
    addImage(urls, PLACEHOLDER_NAME, url);
    return answerFor({ name: PLACEHOLDER_NAME, url });
  };
  const report = (outcomes: Outcome[]) => {
    const missing = outcomes.flatMap((outcome) => ("missing" in outcome ? [outcome.missing] : []));
    if (missing.length > 0) onMissing(missing);
  };

  return {
    fromUrls: async (asked: string[]): Promise<PastedImage[]> => {
      const outcomes = await Promise.all(asked.map(take));
      const answers = await Promise.all(
        outcomes.map((outcome, index) => {
          if ("image" in outcome) return answerFor(outcome.image);
          return removeFromHtml(win, asked[index] as string) ? LEFT_OUT : placeholder();
        }),
      );
      end();
      report(outcomes);
      return answers;
    },
    fromFiles: async (files: File[]): Promise<string[]> => {
      const outcomes = await Promise.all(
        files.map((file) => read(file.arrayBuffer().then((bytes) => new Uint8Array(bytes)))),
      );
      end();
      report(outcomes);
      return outcomes.flatMap((outcome) => ("image" in outcome ? [outcome.image.url] : []));
    },
  };
};

/**
 * Übernimmt die Bilder, sobald das Dokument zu sehen ist. Früher ginge es nicht: Bis dahin lädt
 * sdk-all.js und setzt die eigenen Funktionen der Engine (common/editorscommon.js `loadSdk`). Ist das
 * Dokument inzwischen geschlossen, wartet niemand mehr auf die Antwort.
 */
export const takePastedImages = (intake: ImageIntake): void => {
  const { win, api, onMissing } = intake;
  const { c_oAscAsyncActionType, c_oAscAsyncAction } = win.Asc;
  const lock = [c_oAscAsyncActionType.BlockInteraction, c_oAscAsyncAction.LoadImage] as const;

  win.AscCommon.sendImgUrls = (_api, asked, callback) => {
    api.sync_StartAction(...lock);
    void createIntake(intake)
      .fromUrls([...asked])
      .then((answers) => {
        if (win.closed) return;
        api.sync_EndAction(...lock);
        callback(answers);
      });
  };
  // Hier sperrt und entsperrt die Engine selbst (common/apiBase.js `_uploadCallback`).
  win.AscCommon.UploadImageFiles = (files, ...rest) => {
    const callback = rest.at(-1) as (error: number, urls: string[]) => void;
    void createIntake(intake)
      .fromFiles([...files])
      .then((urls) => {
        if (!win.closed) callback(urls.length > 0 ? ENGINE_ERROR.none : ENGINE_ERROR.imageUrl, urls);
      });
  };
  // Was die Engine beim Ziehen schon am Namen oder an der Größe ablehnt (`ValidateUploadImage`).
  api.asc_registerCallback("asc_onError", (id) => {
    if (id === ENGINE_ERROR.imageType) onMissing([{ reason: "unsupported" }]);
    if (id === ENGINE_ERROR.imageSize) onMissing([{ reason: "tooLarge" }]);
  });
};
