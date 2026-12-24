import type { CellEngineApi, CellWindow } from "./engine-types";

/** Die Felder der Leiste und das Blatt in der Rahmenseite (engine/frame/editor/cell/main/index.html). */
export const FORMULA_INPUT_ID = "ce-cell-content";
export const NAME_BOX_ID = "name-box";
const SHEET_ID = "editor_sdk";

/**
 * Gibt den Fokus aus der Leiste ans Blatt zurück, sobald sie nicht mehr dran ist (#399). Die Engine will das selbst
 * (cell/view/CellEditorView.js close → _blur, WorkbookView.js _setEditorFocus), fokussiert dafür aber `#editor_sdk`,
 * ein `div`, das keinen Fokus annimmt. Bliebe er in der Formelleiste, ginge die nächste Eingabe verloren: Eine
 * Bearbeitung beginnt dort nur mit dem Ereignis `focus` (WorkbookView.js). Am Handy verliert das Feld ihn nur, wie
 * bei der Engine; auf ihrem Eingabefeld ginge die Bildschirmtastatur auf.
 */
export const returnFocusToSheet = (win: CellWindow, api: CellEngineApi, phone: boolean): void => {
  const { document } = win;
  const bar = document.getElementById(FORMULA_INPUT_ID);
  const nameBox = document.getElementById(NAME_BOX_ID);
  const leave = (field: HTMLElement) => {
    // Liegt der Fokus gerade auf der Seite, etwa auf einem Blattreiter, bleibt er dort.
    if (phone || !document.hasFocus()) field.blur();
    else api.getFocusElement().focus();
  };

  const { editEnd, editInCell } = win.Asc.c_oAscCellEditorState;
  api.asc_registerCallback("asc_onEditCell", (state) => {
    if (bar && document.activeElement === bar && (state === editEnd || state === editInCell)) leave(bar);
  });
  // Solange in der Leiste geschrieben wird, entscheidet die Engine: Ein Klick fügt der Formel die Zelle hinzu oder
  // beendet die Bearbeitung. Ohne Bearbeitung steht der Fokus dort noch beim Ansehen und im Zellbezug.
  document.getElementById(SHEET_ID)?.addEventListener(
    "pointerdown",
    () => {
      const { activeElement } = document;
      if (nameBox && activeElement === nameBox) leave(nameBox);
      if (bar && activeElement === bar && !api.wb.cellEditor.isTopLineActive) leave(bar);
    },
    true,
  );
};
