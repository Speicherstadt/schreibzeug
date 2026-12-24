import type { CellEngineApi, CellWindow } from "./engine-types";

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
  document.addEventListener("focusin", ({ target }) => {
    const editor = cellEditor();
    if (editor?.isOpened && editor.isTopLineActive && target === api.getFocusElement()) bar.focus();
  });
  // Die Engine merkt sich den Fokus der Leiste und vergisst ihn nur durch eine Bearbeitung (CellEditorView.js).
  // Auf einer gesperrten Zelle beginnt keine; die nächste hielte sie sonst für eine in der Leiste und nähme nur das
  // erste Zeichen an.
  bar.addEventListener("blur", () => {
    if (!cellEditor()?.isTopLineActive) bar.isFocused = false;
  });
};

/**
 * Die Formelleiste nimmt keine Eingabe an, solange die Engine nur ansehen lässt; lesen, markieren und kopieren
 * geht weiter. Sie beginnt dann zwar keine Bearbeitung (cell/view/WorkbookView.js, `focus` mit `canEdit`), aber der
 * getippte Text bliebe im Feld stehen (#483). `asc_setViewMode` ist der eine Weg dorthin: beim Öffnen und nach
 * einer Trennung oder einem Fehler (common/apiBase.js, asc_coAuthoringDisconnect).
 */
export const lockFormulaBarInViewMode = (win: CellWindow, api: CellEngineApi): void => {
  const bar = win.document.getElementById(FORMULA_INPUT_ID) as HTMLTextAreaElement | null;
  if (!bar) return;
  const setViewMode = api.asc_setViewMode;
  api.asc_setViewMode = (isViewMode) => {
    bar.readOnly = isViewMode;
    setViewMode.call(api, isViewMode);
  };
};
