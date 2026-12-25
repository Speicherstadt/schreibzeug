import { FORMULA_INPUT_ID } from "./cell-focus";
import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasPendingInput } from "./held-commands";
import { hasOpenText } from "./open-cell";

const MODIFIERS: readonly string[] = ["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"];

/** Der Text der offenen Zelle: die Leiste, oder die Fläche über der Zelle (sdkjs cell/view/CellEditorView.js). */
const ENTRY_SELECTOR = `#${FORMULA_INPUT_ID}, #ce-canvas-outer`;

/** So oft fragt es nach, ob die Schrift für offline getippten Text geladen ist. */
const FONT_POLL_MS = 50;

/**
 * Liest die Leiste, ohne auf die Schrift zu warten, so wie die Engine danach (CellEditorView.js `_onInputTextArea`).
 * Ohne neuen Text nicht: Das Ersetzen nimmt einzelnen Zeichen ihre Formatierung, und die Schrift kann noch für die
 * Zelle davor laden.
 */
const readBar = ({ wb: { cellEditor } }: CellEngineApi): void => {
  if (cellEditor.getText() === cellEditor.input.value) return;
  cellEditor.replaceText(0, cellEditor.textRender.getEndOfText(), cellEditor.input.value);
};

/**
 * Was in einer offenen Zelle steht, übersteht eine Unterbrechung der Verbindung (#573). Solange die Engine keine
 * Änderung zulässt, verwirft sie es beim Verlassen der Zelle ohne Meldung (sdkjs cell/view/CellEditorView.js `close`
 * mit `canUndoRedoByRestrictions`). Hier bleibt die Zelle stattdessen offen, wie die Engine es bei einer falschen
 * Formel macht (`callback(false)`), und die Auswahl springt nicht weiter. So kommt auch nichts ohne Sperre des Relays
 * ins Dokument. Escape verwirft wie sonst, und im Ansichtsmodus, also nach dem endgültigen Ende, schließt die Zelle
 * wie bisher: Sonst hielte sie das Blatt für immer fest.
 *
 * Steht die Verbindung wieder, holt es Enter und Tab nach, samt dem Sprung zur nächsten Zelle; ohne ihn überschriebe
 * die nächste Eingabe den Text. Nach einem Klick, oder wenn die Person weitergeschrieben hat, bleibt die Zelle offen,
 * ebenso nach dem Aufruf der Rückgabe: Das Kontextmenü gilt der Zelle, an der es aufging.
 */
export const keepEntryWhileDisconnected = (win: CellWindow, api: CellEngineApi): (() => void) => {
  const entry = {
    /** Holt das Verlassen der Zelle nach. */
    leave: null as (() => void) | null,
    key: null as KeyboardEvent | null,
    /** In der Leiste steht Text, den die Engine ohne Verbindung nicht liest (cell-focus.ts `unreadInput`). */
    isUnread: false,
  };
  // Vor der Engine: Die Taste, mit der sie die Zelle verlässt, setzt `leave` danach. `beforeinput` für das Handy.
  win.document.addEventListener(
    "keydown",
    (event) => {
      if (MODIFIERS.includes(event.key)) return;
      entry.leave = null;
      entry.key = event;
      // Vor dem Verlassen mit Tab gleicht die Engine die Leiste ab, aber nur eine einzelne Einfügung; den Rest ersetzt
      // sie durch den alten Text (CellEditorView.js `_syncEditors`).
      if (event.key === "Tab" && entry.isUnread) readBar(api);
    },
    true,
  );
  win.document.addEventListener(
    "beforeinput",
    () => {
      entry.leave = null;
    },
    true,
  );
  // Ein Klick in den Text selbst beendet in der Engine nichts: Danach geht es hier weiter. Rollen zählt nicht.
  win.document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if ((target as Element).closest(ENTRY_SELECTOR)) entry.leave = null;
    },
    true,
  );
  win.document.getElementById(FORMULA_INPUT_ID)?.addEventListener("input", () => {
    entry.isUnread = !api.canEdit();
  });

  const isInterrupted = () => !api.canUndoRedoByRestrictions() && !api.getViewMode();
  // Erst mit dem Dokument gibt es `wb` und darin den einen Editor für alle Zellen (cell/view/WorkbookView.js).
  api.asc_registerCallback("asc_onDocumentContentReady", () => {
    const editor = api.wb.cellEditor;
    const { close } = editor;
    editor.close = (saveValue, callback) => {
      entry.leave = null;
      const hasText = hasOpenText(api) || entry.isUnread || editor.loadFonts || hasPendingInput(api);
      if (!saveValue || !isInterrupted() || !hasText) {
        entry.isUnread = false;
        if (saveValue && editor.loadFonts) readBar(api);
        return close.call(editor, saveValue, callback);
      }
      const { key } = entry;
      // Nur Enter und Tab geben `callback` mit; darin springt die Engine weiter (`_tryCloseEditor`) und liest die
      // Taste aus ihrem einen Ereignis, das jede spätere überschreibt (common/Drawings/WorkEvents.js).
      if (callback && key) {
        // Tab, das die Zelle nicht verlässt, überließe die Engine dem Browser: Der Fokus ginge aus der Tabelle.
        key.preventDefault();
        const { value } = editor.input;
        entry.leave = () => {
          // Ein Bezug, der seitdem in die Formel geklickt ist, ändert den Text: Auch dann geht es hier weiter.
          if (editor.input.value !== value) return;
          win.AscCommon.check_KeyboardEvent(key);
          editor.close(true, callback);
        };
      }
      callback?.(false);
      return false;
    };
  });

  const leaveOnceRead = () => {
    if (!entry.leave || isInterrupted()) return;
    // Offline Getipptes liest die Engine erst, wenn seine Schrift geladen ist (CellEditorView.js `_onInputTextArea`).
    if (api.wb.cellEditor.loadFonts) win.setTimeout(leaveOnceRead, FONT_POLL_MS);
    else entry.leave();
  };
  api.asc_registerCallback("asc_onChangeRestrictions", leaveOnceRead);
  // Lässt das Relay die Engine nicht zurück, stellt sie gleich danach auf „nur ansehen“ (common/apiBase.js
  // `setViewModeDisconnect`) und verwürfe den Text. Auf die Schrift kann er dann nicht mehr warten.
  api.asc_registerCallback("asc_onCoAuthoringDisconnect", () => entry.leave?.());
  return () => {
    entry.leave = null;
  };
};
