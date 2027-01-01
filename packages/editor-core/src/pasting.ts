import type { CommonEventArgs, EngineApiBase, EngineWindow } from "./engine-types";

/**
 * Solange die Bilder eines Einfügens unterwegs sind, sperrt sich die Engine. Strg+V fragt dann, ob
 * eine Aktion läuft; Ziehen und „Bild …“ tun das nicht oder brechen still ab. Hier steht, was dafür nötig ist.
 */

type Engine = { win: EngineWindow; api: EngineApiBase<CommonEventArgs> };

/** Wie oft nachgesehen wird, ob die Engine fertig ist; sie meldet es nicht. */
const POLL_MS = 50;

/** common/Drawings/Externals.js `ImageLoadStatus.Loading` */
const IMAGE_LOADING = 0;

/** So lange darf die Engine nach der Übergabe höchstens noch an den Bildern laden und speichern. */
const SETTLE_LIMIT_MS = 30_000;

/**
 * So lange danach gilt ein Einfügen höchstens noch: etwas länger, als die Engine auf die Antwort zu den
 * Sperren wartet (common/docscoapi.js `errorTimeOut`, 10 s). Eine Grenze braucht es, weil die Tabelle
 * `pasteStart` für immer stehen lässt, wenn sie ein Einfügen ablehnt, etwa weil jemand in der Zelle schreibt
 * (cell/view/WorksheetView.js `setSelectionInfo`).
 */
const PASTE_END_LIMIT_MS = 12_000;

const until = async (holds: () => boolean, limitMs: number): Promise<void> => {
  const end = Date.now() + limitMs;
  while (!holds() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
};

/**
 * Ruft die Engine aus einer Promise der App auf. Ihren Fehler meldete der Browser sonst im Fenster der App;
 * sie hört nur in ihrem eigenen auf ihn (common/apiBase.js `sendUnhandledError`) und sperrte sich nicht.
 */
export const callEngine = (win: EngineWindow, call: () => void): void => {
  try {
    call();
  } catch (error) {
    win.reportError(error);
  }
};

/**
 * Merkt sich, wie lange ein Einfügen dauert, und sagt es weiter. Mit der Antwort auf die Bilder ist es
 * nicht zu Ende: Die Engine lädt sie noch und fragt zu zweit nach den Sperren. Bis dahin gilt `pasteStart`
 * (common/clipboard_base.js `Paste_Process_End`), beim Ziehen in Texte und beim Einfügen in Präsentationen
 * nur ihre globale Sperre (word/Editor/CollaborativeEditing.js `OnEnd_CheckLock`).
 */
export const trackPasting = (
  { win, api }: Engine,
  tell: (pasting: boolean) => void,
  isConnected: () => boolean,
) => {
  const running = new Set<object>();
  // Ohne Verbindung hält die Engine die globale Sperre, bis sie wieder da ist (common/apiBase.js
  // `sync_StartAction`), und fragt niemanden.
  const isAsking = () => isConnected() && win.AscCommon.CollaborativeEditing?.Get_GlobalLock?.() === true;
  // Solange sie speichert, stellt sie die Frage nach den Sperren zurück (common/docscoapi.js `askLock`).
  const isSaving = () => isConnected() && api.canSave === false;
  const isPasted = () =>
    !(api.isLongAction() || win.AscCommon.g_specialPasteHelper?.pasteStart || isAsking());
  const isLoading = (url: string) => api.ImageLoader?.map_image_index[url]?.Status === IMAGE_LOADING;
  /**
   * Beginnt ein Einfügen; das Ergebnis aufgerufen, ist alles übergeben. `images` sind Bilder für
   * `_addImageUrl`: Die lädt die Engine, ohne sich zu sperren, und fügt sie erst danach ein.
   */
  const begin = (): ((images?: string[]) => void) => {
    const paste = {};
    running.add(paste);
    tell(true);
    return (images = []) => {
      const isFree = () => win.closed || !(api.isLongAction() || images.some(isLoading) || isSaving());
      void until(isFree, SETTLE_LIMIT_MS)
        .then(() => until(() => win.closed || isPasted(), PASTE_END_LIMIT_MS))
        .then(() => {
          running.delete(paste);
          tell(running.size > 0);
        });
    };
  };
  /** „Bild …“, sobald die Engine wieder etwas annimmt; vorher bräche `AddImageUrl` ohne ein Wort ab (common/apiBase.js). */
  const insertWhenFree = async (url: string): Promise<void> => {
    if (!api.isLongAction()) return api.AddImageUrl([url]);
    const handedOver = begin();
    await until(() => win.closed || !api.isLongAction(), Number.POSITIVE_INFINITY);
    if (!win.closed) callEngine(win, () => api.AddImageUrl([url]));
    handedOver([url]);
  };
  return { begin, insertWhenFree, isRunning: () => running.size > 0 };
};

export type Pasting = ReturnType<typeof trackPasting>;

/**
 * Nimmt nichts Gezogenes an, solange die Engine beschäftigt ist. Sie prüft das nur bei Strg+V
 * (common/editorscommon.js `InitDragAndDrop`), hält aber nur ein Einfügen zugleich (word/api.js
 * `pre_Paste`): Das erste ginge verloren, und die Sperre endete nie.
 */
export const refuseDropsWhileBusy = ({ win, api }: Engine): void => {
  const refuse = (event: DragEvent) => {
    if (!api.isLongAction()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };
  win.addEventListener("dragover", refuse, true);
  win.addEventListener("drop", refuse, true);
};

/** Was die Knöpfe und Menüs aufrufen: word/api.js, slide/api.js und cell/api.js. */
type UndoApi = { [Name in "Undo" | "Redo" | "asc_Undo" | "asc_Redo"]?: () => void };

/**
 * Nimmt nichts zurück, solange ein Einfügen unterwegs ist, wie die Engine selbst bei Strg+Z. Sein Schritt
 * im Verlauf beginnt schon mit Strg+V (word/api.js `asc_PasteData`). Nähme „Rückgängig“ ihn weg, käme das
 * Eingefügte in den Schritt davor; ist der schon gesendet, bekämen es die anderen nie (word/Editor/History.js).
 */
export const refuseUndoWhilePasting = (engine: Engine, pasting: Pasting): void => {
  const api: EngineApiBase<CommonEventArgs> & UndoApi = engine.api;
  for (const name of ["Undo", "Redo", "asc_Undo", "asc_Redo"] as const) {
    const run = api[name];
    if (!run) continue;
    api[name] = () => {
      if (!(pasting.isRunning() && api.isLongAction())) run.call(api);
    };
  }
};
