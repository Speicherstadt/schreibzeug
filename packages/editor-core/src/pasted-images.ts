import type { CommonEventArgs, EngineApiBase, EngineWindow, PastedImage } from "./engine-types";
import { addImage, type ImageStore } from "./media";
import { callEngine, type Pasting, refuseDropsWhileBusy, refuseUndoWhilePasting } from "./pasting";

/**
 * Die Bilder in eingefügtem und hineingezogenem Inhalt. Die Engine sperrt sich, schickt ihre Adressen
 * an den Document Server und wartet ohne Zeitgrenze auf dessen Antwort (common/wordcopypaste.js
 * `sendImgUrls`); eine hineingezogene Datei lädt sie selbst dorthin (common/editorscommon.js
 * `UploadImageFiles`). Beides beantwortet hier der Browser: Er liest das Bild und legt es in denselben
 * Speicher wie „Bild …“. Keine Adresse geht an den Server, also kann ihn niemand irgendwohin schicken.
 */

/**
 * Warum ein Bild fehlt: Es liegt auf einer fremden Seite, das andere Dokument gibt es nicht mehr her,
 * die Datei ist kein Bild oder zu groß, das Dokument ist nur zum Ansehen offen, oder der Speicher hat
 * es nicht genommen. Bei `disconnected` fehlt nicht nur das Bild, sondern alles, was eingefügt wurde.
 */
export type MissingImage =
  | { reason: "foreign" | "unreadable" | "unsupported" | "tooLarge" | "readOnly" | "disconnected" }
  | { reason: "failed"; error: unknown };

/** So lange dürfen die Bilder eines Einfügens dauern; solange nimmt das Dokument keine Eingabe an. */
export const PASTE_TIMEOUT_MS = 30_000;

/** common/errorCodes.js `c_oAscError.ID`, soweit es um Bilder geht. */
const ENGINE_ERROR = { none: 0, imageSize: -9, imageType: -10, imageUrl: -13 };

type Outcome = { image: PastedImage } | { missing: MissingImage };

/** Wo der Server die Bilder einer Datei ausliefert (apps/server src/files/routes.ts). */
const STORED_IMAGE = /\/api\/files\/[^/]+\/media\/[^/]+$/;

/**
 * Steht in kopierten Schreibzeug-Inhalten für ein Bild, das fehlt: ein graues Feld mit Kreuz (48 × 36,
 * PNG). Ohne Bild unter dem Namen schriebe x2t einen Verweis auf eine Datei, die es nicht gibt. Jeder
 * Editor hält es selbst bereit (`providePlaceholder`): Es muss auch da sein, wenn der Speicher ausfällt.
 */
const PLACEHOLDER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAkAQMAAAD1iytJAAAABlBMVEX09PVxcXr0ryA6AAAAdklEQVR42k3PwQnDMAyF4d8E3BxScDfJSO4mgkDoOBkh2SSbtJL8DtXlA2NJT3yzuPF6cARPPsGLPXizBRdmUArWoTorLM4MzanQnQlOBysEvSbrkswtqT0p9o8e9UUNah/DNFqLtFYhFGkEVFyF1yk6TGeOo3/JFCnp0rsn+AAAAABJRU5ErkJggg==";
const PLACEHOLDER_NAME = "missing-picture.png";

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

/** Trägt den Platzhalter in das Dokument ein, bevor es öffnet; die Adresse endet mit dem Fenster. */
export const providePlaceholder = (win: EngineWindow): void => {
  const url = win.URL.createObjectURL(new win.Blob([decodeDataUrl(PLACEHOLDER) as BlobPart]));
  addImage(win.AscCommon.g_oDocumentUrls, PLACEHOLDER_NAME, url);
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

/** Die ersten Bytes eines BMP: „BM“ (BITMAPFILEHEADER). */
const isBmp = ([first, second]: Uint8Array): boolean => first === 0x42 && second === 0x4d;

const toPng = async ({ document }: EngineWindow, bitmap: ImageBitmap): Promise<Uint8Array | null> => {
  const { width, height } = bitmap;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return png && new Uint8Array(await png.arrayBuffer());
};

/**
 * Das Bild, wie es ins Dokument darf; null, wenn der Browser es nicht lesen kann. Der Server sieht nur die
 * ersten Bytes an, und an einem Bild, das x2t nicht erkennt, bricht das Speichern der ganzen Datei ab.
 * An einem BMP bricht es immer ab (#486), deshalb wird daraus ein PNG.
 */
const readable = async (win: EngineWindow, bytes: Uint8Array): Promise<Uint8Array | null> => {
  const bitmap = await win.createImageBitmap(new win.Blob([bytes as BlobPart])).catch(() => null);
  if (!bitmap) return null;
  const image = isBmp(bytes) ? await toPng(win, bitmap) : bytes;
  bitmap.close();
  return image;
};

const readFile = async (file: File): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());

/**
 * Sucht in einem Dokument mit fremdem HTML. Ein `<img name="querySelectorAll">` darin verdeckt die
 * Methode des Dokuments, deshalb kommt sie vom Prototyp.
 */
const find = <T extends Element>(root: Document | null | undefined, selector: string): T[] =>
  root ? [...Document.prototype.querySelectorAll.call(root, selector)].map((element) => element as T) : [];

/** Wo die Engine gerade HTML aus der Zwischenablage liest (common/clipboard_base.js `CommonIframe_PasteStart`). */
const clipboardHtml = ({ document }: EngineWindow) =>
  find<HTMLIFrameElement>(document, "#asc_pasteFrame")[0]?.contentDocument;
/** Wo sie hineingezogenes HTML liest (common/apiBase_plugins.js `_pluginMethod_PasteHtml`). */
const DROPPED = "#pmpastehtml";

/** Die Bilder in dem HTML, das die Engine gerade einfügt. */
const pastedElements = (win: EngineWindow): HTMLImageElement[] => [
  ...find<HTMLImageElement>(clipboardHtml(win), "img"),
  ...find<HTMLImageElement>(win.document, `${DROPPED} img`),
];

/**
 * Die Bilddatei, die neben dem HTML in der Zwischenablage liegt: „Bild kopieren“ im Browser legt beides
 * hinein, und die Engine nimmt das HTML und hebt die Datei nur auf (common/clipboard_base.js
 * `_private_onpaste`). Nur wenn das HTML nichts als dieses Bild ist; neben Text kann die Datei auch ein
 * Bild des ganzen Inhalts sein.
 */
const copiedFile = (win: EngineWindow, asked: string[]): File | null => {
  const files = win.AscCommon.g_specialPasteHelper?.specialPasteData.images ?? [];
  const text = find(clipboardHtml(win), "body")[0]?.textContent?.trim();
  if (asked.length !== 1 || files.length !== 1 || text !== "" || find(win.document, DROPPED)[0]) return null;
  return files[0] ?? null;
};

/**
 * Nimmt ein fehlendes Bild aus dem HTML, das die Engine gerade einfügt; sonst stünde dort, wo die
 * Meldung sagt, dass es wegfiel, der Platzhalter.
 */
const removeFromHtml = (win: EngineWindow, url: string): void => {
  for (const image of pastedElements(win))
    if (image.src === url || image.getAttribute("src") === url) image.remove();
};

/**
 * Setzt in der Tabelle den Ort des gespeicherten Bildes an die Stelle seiner alten Adresse. Sie legt das
 * Bild erst mit der Adresse aus dem HTML an und ersetzt sie danach (cell/view/WorksheetView.js
 * `_doPaste`): Alle in der Sitzung und das Protokoll des Servers bekämen die fremde Adresse oder das
 * ganze eingebettete Bild. `asked` ist die Liste der Engine, in der sie die Antwort wiederfindet
 * (cell/model/clipboard.js `_getImageFromHtml`). Text und Präsentation ersetzen die Adresse vorher und
 * suchen das Bild über sie. Der Anhang unterscheidet den Ort von einem Bild, das schon im Dokument ist;
 * das fragte die Engine nicht noch einmal ab (common/wordcopypaste.js `GetObjectsForImageDownload`).
 */
const renameSources = (win: EngineWindow, asked: string[], places: Array<string | null>): void => {
  const elements = pastedElements(win);
  for (const [index, place] of places.entries()) {
    const element = elements.find((image) => image.src === asked[index]);
    if (!place || !element) continue;
    const source = `${place}#pasted-${index}`;
    element.src = source;
    asked[index] = source;
  }
};

/** Der Platzhalter als Antwort an die Engine. */
const placeholderOf = ({ AscCommon }: EngineWindow): PastedImage => {
  const path = `media/${PLACEHOLDER_NAME}`;
  return { url: AscCommon.g_oDocumentUrls.getUrls()[path] ?? "", path };
};

export type ImageIntake = {
  win: EngineWindow;
  api: EngineApiBase<CommonEventArgs>;
  images: ImageStore | undefined;
  /** Ob es die Tabelle ist, siehe `renameSources`. */
  spreadsheet: boolean;
  onMissing: (missing: MissingImage[]) => void;
  /** Wartet auf die Verbindung zu den anderen, höchstens `limitMs`; ergibt, ob sie besteht. */
  connection: (limitMs: number) => Promise<boolean>;
  pasting: Pasting;
};

/** Liest und speichert die Bilder eines Einfügens; was fehlt, geht an `onMissing`. */
const createIntake = ({ win, images, spreadsheet, onMissing }: ImageIntake) => {
  const urls = win.AscCommon.g_oDocumentUrls;
  const { inTime, end } = startDeadline();

  const store = async (bytes: Uint8Array): Promise<Outcome> => {
    if (!images) return { missing: { reason: "readOnly" } };
    try {
      const image = await inTime(readable(win, bytes));
      if (!image) return { missing: { reason: "unsupported" } };
      const { name, url } = await inTime(images.upload(image));
      // Gleich lädt die Engine das Bild von dort und sperrt sich dabei wieder, ohne Zeitgrenze (word/api.js
      // `pre_Paste`). Einmal hier geladen, kommt es dann aus dem Cache des Browsers.
      await inTime(readImage(win, url));
      addImage(urls, name, url);
      return { image: { url, path: `media/${name}` } };
    } catch (error) {
      return { missing: { reason: "failed", error } };
    }
  };
  const read = async (work: Promise<Uint8Array>): Promise<Outcome> => {
    const bytes = await inTime(work).catch(() => null);
    return bytes ? store(bytes) : { missing: { reason: "unreadable" } };
  };
  const take = async (url: string, file: File | null): Promise<Outcome> => {
    if (url.startsWith("data:")) return read((async () => decodeDataUrl(url))());
    if (isOwnImage(win, url)) return read(readImage(win, url));
    if (file) return read(readFile(file));
    return { missing: { reason: "foreign" } };
  };
  const report = (outcomes: Outcome[]) => {
    const missing = outcomes.flatMap((outcome) => ("missing" in outcome ? [outcome.missing] : []));
    if (missing.length > 0) onMissing(missing);
  };

  return {
    fromUrls: async (asked: string[]): Promise<PastedImage[]> => {
      const file = copiedFile(win, asked);
      const outcomes = await Promise.all(asked.map((url) => take(url, file)));
      end();
      for (const [index, url] of asked.entries())
        if (!("image" in (outcomes[index] as Outcome))) removeFromHtml(win, url);
      if (spreadsheet)
        renameSources(
          win,
          asked,
          outcomes.map((outcome) => ("image" in outcome ? outcome.image.url : null)),
        );
      report(outcomes);
      return outcomes.map((outcome) => ("image" in outcome ? outcome.image : placeholderOf(win)));
    },
    fromFiles: async (files: File[]): Promise<string[]> => {
      const outcomes = await Promise.all(files.map((file) => read(readFile(file))));
      end();
      report(outcomes);
      return outcomes.flatMap((outcome) => ("image" in outcome ? [outcome.image.url] : []));
    },
  };
};

/**
 * Übernimmt die Bilder, sobald das Dokument zu sehen ist. Früher ginge es nicht: Bis dahin lädt
 * sdk-all.js und setzt das `sendImgUrls` der Engine (common/editorscommon.js `loadSdk`). Ist das
 * Dokument inzwischen geschlossen, wartet niemand mehr auf die Antwort.
 */
export const takePastedImages = (intake: ImageIntake): void => {
  const { win, api, onMissing, pasting } = intake;
  const { c_oAscAsyncActionType, c_oAscAsyncAction } = win.Asc;
  const lock = [c_oAscAsyncActionType.BlockInteraction, c_oAscAsyncAction.LoadImage] as const;
  refuseDropsWhileBusy(intake);
  refuseUndoWhilePasting(intake, pasting);

  /**
   * Ohne Verbindung verwirft die Tabelle alles Eingefügte, auch den Text, ohne es zu sagen
   * (cell/view/WorksheetView.js `setSelectionInfo`). Die anderen Editoren fügen es trotzdem ein und
   * senden es später. Ergibt, ob die Engine nimmt, was sie jetzt bekommt.
   */
  const waitForConnection = async (): Promise<boolean> => {
    if (!intake.spreadsheet || (await intake.connection(PASTE_TIMEOUT_MS))) return true;
    onMissing([{ reason: "disconnected" }]);
    return false;
  };

  win.AscCommon.sendImgUrls = (_api, asked, callback) => {
    const handedOver = pasting.begin();
    api.sync_StartAction(...lock);
    void createIntake(intake)
      .fromUrls(asked)
      // Was auch schiefgeht, die Sperre endet.
      .catch((error: unknown) => {
        onMissing([{ reason: "failed", error }]);
        return asked.map(() => placeholderOf(win));
      })
      .then(async (answers) => {
        const isTaken = await waitForConnection();
        if (win.closed) return;
        // Erst die Antwort: Lehnt das Relay die Sperre für das Einfügen ab, nimmt die Engine den letzten Schritt
        // zurück, sobald keine Aktion mehr läuft (slide/Editor/CollaborativeEditing.js `OnCallback_AskLock`).
        // Käme das vorher, stünde das Eingefügte danach nur bei dieser Person.
        callEngine(win, () => callback(answers));
        api.sync_EndAction(...lock);
        // Ein verworfenes Einfügen beendet die Tabelle nicht selbst; es gälte für immer als unterwegs.
        if (!isTaken) win.AscCommon.g_specialPasteHelper?.Paste_Process_End();
      })
      .finally(() => handedOver());
  };
  // Hier sperrt und entsperrt die Engine selbst (common/apiBase.js `_uploadCallback`).
  win.AscCommon.UploadImageFiles = (files, ...rest) => {
    const handedOver = pasting.begin();
    const callback = rest.at(-1) as (error: number, urls: string[]) => void;
    void createIntake(intake)
      .fromFiles([...files])
      .then(async (urls) => {
        if (urls.length > 0) await waitForConnection();
        const error = urls.length > 0 ? ENGINE_ERROR.none : ENGINE_ERROR.imageUrl;
        if (!win.closed) callEngine(win, () => callback(error, urls));
        handedOver(urls);
      });
  };
  // Was die Engine beim Ziehen schon am Namen oder an der Größe ablehnt (`ValidateUploadImage`).
  api.asc_registerCallback("asc_onError", (id) => {
    if (id === ENGINE_ERROR.imageType) onMissing([{ reason: "unsupported" }]);
    if (id === ENGINE_ERROR.imageSize) onMissing([{ reason: "tooLarge" }]);
  });
};
