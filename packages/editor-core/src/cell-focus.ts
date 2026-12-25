import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasQueuedInput } from "./held-commands";

/** Die Felder der Leiste und das Blatt in der Rahmenseite (engine/frame/editor/cell/main/index.html). */
export const FORMULA_INPUT_ID = "ce-cell-content";
export const NAME_BOX_ID = "name-box";
const SHEET_ID = "editor_sdk";

/** Das Feld der Formelleiste mit dem Merkmal, das die Engine daran setzt (cell/view/WorkbookView.js). */
type FormulaInput = HTMLElement & { isFocused?: boolean };

/**
 * Gibt den Fokus aus der Leiste ans Blatt zurück, sobald sie nicht mehr dran ist (#399). Bliebe er in der
 * Formelleiste, ginge die nächste Eingabe verloren: Eine Bearbeitung beginnt dort nur mit dem Ereignis `focus`
 * (sdkjs cell/view/WorkbookView.js). Am Handy verliert das Feld ihn nur; auf dem Eingabefeld der Engine ginge die
 * Bildschirmtastatur auf.
 */
export const returnFocusToSheet = (win: CellWindow, api: CellEngineApi, phone: boolean): void => {
  const { document } = win;
  const bar = document.getElementById(FORMULA_INPUT_ID) as FormulaInput | null;
  const nameBox = document.getElementById(NAME_BOX_ID);
  const sheet = document.getElementById(SHEET_ID);
  if (!bar || !nameBox || !sheet) return;
  // Beim Laden fehlt `wb` noch, und mit ihm das Eingabefeld der Engine (cell/api.js, WorkbookView.js).
  const cellEditor = () => (api.wb as CellEngineApi["wb"] | null)?.cellEditor;
  const leave = (field: HTMLElement) => {
    // Liegt der Fokus gerade auf der Seite, etwa auf einem Blattreiter, bleibt er dort.
    if (phone || !document.hasFocus()) field.blur();
    else api.getFocusElement().focus();
  };

  // Die Engine gibt den Fokus nach einer Bearbeitung und bei einer gesperrten Zelle selbst ab, aber an dieses `div`,
  // das keinen annimmt (WorkbookView.js _setEditorFocus). Hier bekommt ihr Aufruf ein Ziel.
  sheet.focus = () => {
    if (document.activeElement === bar) leave(bar);
  };
  // Solange in der Leiste geschrieben wird, entscheidet die Engine: Ein Klick fügt der Formel die Zelle hinzu oder
  // beendet die Bearbeitung. Ohne Bearbeitung steht der Fokus dort noch beim Ansehen und im Zellbezug.
  sheet.addEventListener(
    "pointerdown",
    () => {
      const { activeElement } = document;
      const editor = cellEditor();
      if (!editor) return;
      if (activeElement === nameBox) leave(nameBox);
      if (activeElement === bar && !editor.isTopLineActive) leave(bar);
    },
    true,
  );
  // Das Eingabefeld der Engine nimmt keine Zeichen an, solange in der Leiste geschrieben wird (cell/api.js
  // asc_IsFocus). Am Handy bekommt es den Fokus nach einer in die Formel getippten Zelle (cell/view/mobileTouch.js),
  // sonst nach einem Menü. Am Ende einer Bearbeitung ist `isOpened` schon vor `_setEditorFocus` false.
  // Wartet schon das Ende der Eingabe, gehört alles danach in die nächste Zelle und damit ins Eingabefeld.
  const stayInBar = () => {
    const editor = cellEditor();
    if (hasQueuedInput(api) || !editor?.isOpened || !editor.isTopLineActive) return;
    if (document.activeElement === api.getFocusElement()) bar.focus();
  };
  document.addEventListener("focusin", stayInBar);
  // Reißt die Verbindung ab, fällt das wartende Ende weg (held-input.ts), und in der Leiste geht es weiter. Liegt der
  // Fokus gerade auf der Seite, holt ihn erst `focusin` zurück. Die Engine meldet es, bevor es gilt.
  api.asc_registerCallback("asc_onChangeRestrictions", () =>
    queueMicrotask(() => document.hasFocus() && stayInBar()),
  );
  // Die Engine merkt sich den Fokus der Leiste und vergisst ihn nur durch eine Bearbeitung (CellEditorView.js).
  // Auf einer gesperrten Zelle beginnt keine; die nächste hielte sie sonst für eine in der Leiste und nähme nur das
  // erste Zeichen an.
  bar.addEventListener("blur", () => {
    if (!cellEditor()?.isTopLineActive) bar.isFocused = false;
  });
};

/**
 * Die Formelleiste nimmt keine Eingabe an, solange die Engine keine Änderung zulässt; lesen, markieren und kopieren
 * geht weiter. Sie beginnt dann zwar keine Bearbeitung (cell/view/WorkbookView.js, `focus` mit `canEdit`), aber der
 * getippte Text bliebe im Feld stehen (#483). `canEdit` (common/apiBase.js) hängt an zweierlei: am Ansichtsmodus
 * (`asc_setViewMode`, auch nach einem Fehler und nach der endgültigen Trennung) und an den Einschränkungen
 * (`asc_onChangeRestrictions`, während die Verbindung unterbrochen ist).
 * Eine offene Eingabe schreibt während einer Unterbrechung weiter; gesperrt wird nach ihrem Ende. Im Ansichtsmodus
 * verwirft die Engine sie (cell/view/CellEditorView.js `close`), also ist das Feld gleich gesperrt.
 */
export const lockFormulaBarWhileViewing = (win: CellWindow, api: CellEngineApi): void => {
  const bar = win.document.getElementById(FORMULA_INPUT_ID) as HTMLTextAreaElement | null;
  if (!bar) return;
  const isEditing = () => Boolean((api.wb as CellEngineApi["wb"] | null)?.cellEditor?.isOpened);
  const follow = () => {
    bar.readOnly = !api.canEdit() && (api.getViewMode() || !isEditing());
  };
  const setViewMode = api.asc_setViewMode;
  api.asc_setViewMode = (isViewMode) => {
    setViewMode.call(api, isViewMode);
    follow();
  };
  const handOver = unreadInput(bar, api, isEditing);
  api.asc_registerCallback("asc_onChangeRestrictions", () => {
    follow();
    handOver();
  });
  api.asc_registerCallback("asc_onEditCell", follow);
  beginEntryOnInput(bar, api, isEditing);
};

/**
 * Eine Bearbeitung beginnt nur mit dem Ereignis `focus` (cell/view/WorkbookView.js). Steht der Fokus schon in der
 * Leiste, wenn sie wieder frei wird, ginge die nächste Eingabe verloren. Die Bearbeitung beginnt deshalb mit ihr und
 * nicht schon beim Freigeben: Von selbst sperrte sie die Zelle für andere und rückte das Blatt zu ihr. Lässt die
 * Engine sie nicht zu (geschützte Zelle), bleibt auch kein Text im Feld stehen. Enter beendet sonst eine Bearbeitung;
 * ohne offene käme ein Zeilenumbruch in die Zelle.
 */
const beginEntryOnInput = (bar: HTMLTextAreaElement, api: CellEngineApi, isEditing: () => boolean): void => {
  bar.addEventListener("beforeinput", (event) => {
    if (isEditing() || !api.canEdit()) return;
    const isEnter = event.inputType === "insertLineBreak" || event.inputType === "insertParagraph";
    if (!isEnter) bar.dispatchEvent(new Event("focus"));
    if (!isEditing()) event.preventDefault();
  });
};

/**
 * Während einer Unterbrechung liest die Engine eine offene Eingabe nicht (cell/view/CellEditorView.js
 * `_onInputTextArea` mit `canEdit`). Danach bekommt sie das Ereignis noch einmal, sonst fehlte der Text, wenn nur noch
 * Enter kommt. Ohne neuen Text nicht: Sie ersetzt dabei den ganzen Inhalt.
 */
const unreadInput = (bar: HTMLTextAreaElement, api: CellEngineApi, isEditing: () => boolean) => {
  const entry = { isUnread: false };
  bar.addEventListener("input", () => {
    entry.isUnread = !api.canEdit();
  });
  return (): void => {
    if (!api.canEdit()) return;
    if (entry.isUnread && isEditing()) bar.dispatchEvent(new Event("input"));
    entry.isUnread = false;
  };
};
