import type { ClipboardWindow, CutApi } from "./engine-types";
import { createStore } from "./store";

/** Setzt für die Dauer von `run` eine andere Funktion ein. */
const replacing = <T extends object, K extends keyof T, R>(
  target: T,
  name: K,
  replacement: T[K],
  run: () => R,
): R => {
  const before = target[name];
  target[name] = replacement;
  try {
    return run();
  } finally {
    target[name] = before;
  }
};

/** Merkt sich, ob ab jetzt im Frame jemand tippt oder klickt; die Antwort beendet das Zuhören. */
const followInput = (win: ClipboardWindow): (() => boolean) => {
  const hasInput = createStore(false);
  const note = () => hasInput.set(() => true);
  const names = ["keydown", "compositionstart", "pointerdown"] as const;
  for (const name of names) win.addEventListener?.(name, note, true);
  return () => {
    for (const name of names) win.removeEventListener?.(name, note, true);
    return hasInput.get();
  };
};

/**
 * Führt „Kopieren“ oder „Ausschneiden“ der Engine aus und lässt sie erst löschen, wenn der Browser den Inhalt
 * hat. Sie selbst löscht sofort und verwirft die Ablehnung (common/clipboard_base.js Copy_New), und auch ohne
 * `navigator.clipboard` löscht sie, wenn `execCommand` ablehnt (Button_Cut): Der Inhalt wäre dann weg.
 * Die Antwort ist false, wenn der Browser ablehnt; schreibt die Engine mit `navigator.clipboard`, kommt sie später.
 */
export const cutAfterWrite = (
  win: ClipboardWindow,
  api: CutApi,
  run: () => boolean | undefined,
): boolean | Promise<boolean> => {
  const { clipboard } = win.navigator;
  const engine = win.AscCommon.g_clipboardBase;
  const writes: Promise<void>[] = [];
  const cuts: (() => void)[] = [];
  const remove = api.asc_SelectionCut;
  const askToCut = () => {
    cuts.push(() => remove.call(api));
  };
  const runWatched = () => {
    if (!clipboard) return run();
    const { write } = clipboard;
    const watchedWrite: Clipboard["write"] = (items) => {
      const written = write.call(clipboard, items);
      writes.push(written);
      return written;
    };
    return replacing(clipboard, "write", watchedWrite, run);
  };
  const isAccepted = replacing(api, "asc_SelectionCut", askToCut, runWatched) !== false;
  const [cut] = cuts;
  const [written] = writes;
  // Mit `bCut` wie in der Engine: Zellen merkt die Tabelle nur vor und leert sie beim Einfügen
  // (cell/view/WorksheetView.js isNeedSelectionCut).
  const cutNow = () => {
    if (cut && engine) replacing(engine, "bCut", true, cut);
    else cut?.();
  };
  if (!written) {
    if (isAccepted) cutNow();
    return isAccepted;
  }
  const hasInput = followInput(win);
  return written.then(
    () => {
      // Wer schon weiterschreibt, hat eine andere Auswahl; der Inhalt bleibt dann auch im Dokument.
      if (!hasInput()) cutNow();
      return true;
    },
    () => {
      hasInput();
      return false;
    },
  );
};
