import { FORMULA_INPUT_ID } from "./cell-focus";
import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasOpenText } from "./open-cell";

/**
 * Was in einer offenen Zelle steht, übersteht eine Unterbrechung der Verbindung (#573). Solange die Engine keine
 * Änderung zulässt, verwirft sie es beim Verlassen der Zelle ohne Meldung (sdkjs cell/view/CellEditorView.js `close`
 * mit `canUndoRedoByRestrictions`). Hier bleibt die Zelle stattdessen offen, wie die Engine es bei einer falschen
 * Formel macht (`callback(false)`), und die Auswahl springt nicht weiter. So kommt auch nichts ohne Sperre des Relays
 * ins Dokument. Escape verwirft wie sonst.
 *
 * Steht die Verbindung wieder, holt es das Verlassen nach. Hat die Person danach noch etwas gedrückt, bleibt die Zelle
 * offen: Sie schreibt vielleicht weiter, und in einer geschlossenen Zelle überschriebe das nächste Zeichen den Inhalt.
 */
export const keepEntryWhileDisconnected = (win: CellWindow, api: CellEngineApi): void => {
  /** `isUnread`: in der Leiste steht Text, den die Engine ohne Verbindung nicht liest (cell-focus.ts `unreadInput`). */
  const entry = { isLeft: false, isUnread: false };
  const goOn = () => {
    entry.isLeft = false;
  };
  // Vor der Engine: Die Taste, mit der sie die Zelle verlässt, setzt es danach wieder. `beforeinput` für das Handy.
  win.document.addEventListener("keydown", goOn, true);
  win.document.addEventListener("beforeinput", goOn, true);

  win.document.getElementById(FORMULA_INPUT_ID)?.addEventListener("input", () => {
    entry.isUnread = !api.canEdit();
  });

  // Erst mit dem Dokument gibt es `wb` und darin den einen Editor für alle Zellen (cell/view/WorkbookView.js).
  api.asc_registerCallback("asc_onDocumentContentReady", () => {
    const editor = api.wb.cellEditor;
    const { close } = editor;
    editor.close = (saveValue, callback) => {
      const isDropped = !api.canUndoRedoByRestrictions() && (hasOpenText(api) || entry.isUnread);
      entry.isLeft = Boolean(saveValue) && isDropped;
      if (!entry.isLeft) {
        entry.isUnread = false;
        return close.call(editor, saveValue, callback);
      }
      callback?.(false);
      return false;
    };
  });
  api.asc_registerCallback("asc_onChangeRestrictions", () => {
    if (entry.isLeft && api.canUndoRedoByRestrictions()) api.asc_closeCellEditor();
  });
};
