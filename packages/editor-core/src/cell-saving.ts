import type { CoreEvent, CoreState } from "./core-state";
import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasOpenText, isCellOpen } from "./open-cell";
import { holdsUnsent } from "./session-progress";

/**
 * Ein offenes Feld, das das Speichern nicht schließen soll. Was darin getippt ist, steht noch nicht im
 * Dokument, und bis es verlassen ist, sendet die Engine nichts (cell/api.js _autoSaveInner). Sie nennt die
 * Tabelle so lange geändert (asc_isDocumentModified), auch wenn alles gespeichert ist.
 */
export type OpenInput = {
  isOpen: () => boolean;
  /** Ob sich das Dokument geändert hat, seit es so stand wie in `saved`; der Text im Feld zählt nicht. */
  isChanged: (saved: Position | undefined) => boolean;
  /** Ob im Feld etwas anderes steht als in der Kopie mit `saved`. */
  isTyped: (saved: Position | undefined) => boolean;
  /**
   * Bereitet eine Kopie vor: mit dem Text des Felds, außer `auto`. Er steht dafür im Dokument, bis `back`
   * ihn im selben Schritt wieder herausnimmt; die Person schreibt weiter, als wäre nichts gewesen.
   */
  copying: (auto: boolean) => { position: Position; back: () => void };
  onChange: (listener: () => void) => void;
};

/** Was eine Kopie hat: den letzten Schritt des Dokuments und den letzten im offenen Feld. */
export type Position = { step: unknown; field: unknown; typed: unknown };

const NOTHING = () => {};

/** Was die Engine nach einem Rückgängig wieder zeigt (cell/model/History.js UndoRedoEnd). */
const SHOWN_AFTER_UNDO = ["setSelection", "setSelectionState", "showWorksheet"];

/**
 * Nimmt zurück, was nach `before` kam. Auswahl und Blatt bleiben, wie sie sind: Beides gehört gerade der
 * offenen Zelle.
 */
const takeBack = (win: CellWindow, api: CellEngineApi, before: unknown): void => {
  const { History } = win.AscCommon;
  const { handlers } = api.wbModel.handlers;
  const kept = SHOWN_AFTER_UNDO.map((name) => [name, handlers[name]] as const);
  for (const name of SHOWN_AFTER_UNDO) handlers[name] = null;
  try {
    while (History.Index >= 0 && History.Points[History.Index] !== before) History.Undo();
  } finally {
    for (const [name, handler] of kept) handlers[name] = handler;
  }
};

/**
 * Schreibt den Text der offenen Zelle ins Dokument, wie die Engine beim Verlassen (CellEditorView.js close),
 * und gibt zurück, was ihn wieder herausnimmt. Verließe man die Zelle dafür, gingen Schreibmarke, Formatierung
 * und „Rückgängig“ in der Zelle verloren, und „10.1“ machte sie zum Datum, auch wenn danach „10.123“ dasteht.
 * Null, wenn die Engine ihn so nicht annimmt, etwa eine angefangene Formel.
 */
const putIn = (win: CellWindow, api: CellEngineApi): (() => void) | null => {
  const { History } = win.AscCommon;
  const { options, textFlags } = api.wb.cellEditor;
  const before = History.Points[History.Index];
  const undone = History.Points.slice(History.Index + 1);
  const fragments = options.fragments.map((fragment) => fragment.clone());
  for (const fragment of fragments) fragment.initText();
  // Ohne die Tasten von Strg+Umschalt+Enter (Matrixformel): Damit fragte die Engine erst nach einer Sperre.
  options.saveValueCallback(fragments, Object.assign(textFlags.clone(), { ctrlKey: false, shiftKey: false }));
  if (History.Points[History.Index] === before) return null;
  return () => {
    takeBack(win, api, before);
    History.Points.splice(History.Index + 1, Number.POSITIVE_INFINITY, ...undone);
  };
};

export const openCell = (win: CellWindow, api: CellEngineApi): OpenInput => {
  const step = () => win.AscCommon.History.Points[win.AscCommon.History.Index];
  /** Die Liste ist für jede geöffnete Zelle eine neue (CellEditorView.js _setOptions). */
  const field = () => (isCellOpen(api) ? api.wb.cellEditor.undoList : null);
  // Mitten in einer Eingabemethode ist der Text noch unterstrichen und nicht fertig.
  const canPutIn = () => hasOpenText(api) && !api.wb.cellEditor.isStartCompositeInput();

  return {
    isOpen: () => isCellOpen(api),
    isChanged: (saved) => api._haveChanges() && step() !== saved?.step,
    isTyped: (saved) => {
      const typed = field();
      return typed !== null && typed.at(-1) !== (typed === saved?.field ? saved.typed : undefined);
    },
    copying: (auto) => {
      const without = { step: step(), field: field(), typed: undefined };
      const back = !auto && canPutIn() ? putIn(win, api) : null;
      if (!back) return { position: without, back: NOTHING };
      return { position: { ...without, typed: field()?.at(-1) }, back };
    },
    onChange: (listener) => {
      // Die Engine meldet nach jeder Taste, ob sich in der Zelle etwas zurücknehmen lässt (_update).
      api.asc_registerCallback("asc_onCanUndoChanged", listener);
      // Sie sagt vor dem Ende, dass die Zelle verlassen ist (CellEditorView.js close).
      api.asc_registerCallback("asc_onEditCell", () => queueMicrotask(listener));
    },
  };
};

/** Eine Kopie samt dem Text des offenen Felds: Er steht im Dokument, während `held` und `file` es lesen. */
export const withOpenInput = <Held, File>(
  copying: OpenInput["copying"] | undefined,
  auto: boolean,
  copy: { held: () => Held; file: () => File },
): { held: () => Held & { position?: Position | undefined }; file: () => File } => {
  const taken: { back?: (() => void) | undefined } = {};
  return {
    held: () => {
      const field = copying?.(auto);
      taken.back = field?.back;
      return { ...copy.held(), position: field?.position };
    },
    file: () => {
      const file = copy.file();
      taken.back?.();
      return file;
    },
  };
};

/** Liest das Dokument mit dem Text des offenen Felds, in einem Schritt. */
export const readWithText = <Result>(input: OpenInput | undefined, read: () => Result): Result => {
  const field = input?.copying(false);
  try {
    return read();
  } finally {
    field?.back();
  }
};

/**
 * Whether there is something to save. The event carries no value in word and slide; web-apps reads the flag on it.
 */
export const followModified = (
  api: { _haveChanges(): boolean; isDocumentModified(): boolean },
  input: OpenInput | undefined,
  store: { get: () => CoreState },
  dispatch: (event: CoreEvent) => void,
) => {
  const last: { position?: Position | undefined } = {};
  const readModified = () => {
    const { session, document } = store.get();
    // Bei offener Zelle sagt die Engine immer, es sei geändert: Dann zählt, was seit der Kopie dazukam.
    const modified = input?.isOpen()
      ? input.isChanged(last.position)
      : api.isDocumentModified() || (holdsUnsent(session) && !api._haveChanges());
    dispatch({ type: "modified", value: modified });
    const typing = input?.isTyped(last.position) ?? false;
    if (typing !== document.typing) dispatch({ type: "typing", value: typing });
  };
  input?.onChange(readModified);
  const stored = (position: Position | undefined) => {
    last.position = position;
  };
  return { input, readModified, stored };
};
