import { EDITING_ERROR } from "./events";

/** common/errorCodes.js `c_oAscError.Level.Critical`: the document cannot be used. */
const CRITICAL_ERROR_LEVEL = -1;

/**
 * Nimmt beim Ausfall noch auf, was gerade getippt wird, damit die Kopie es enthält. Nur in diesem
 * Moment geht das: `sendUnhandledError` meldet den Fehler, bevor es auf „nur ansehen“ stellt
 * (common/apiBase.js), und danach verwirft die Engine die Eingabe beim Verlassen des Felds
 * (cell/view/CellEditorView.js close, pdf/src/document.js BlurActiveObject). Ebenso, wenn die Verbindung
 * für immer weg ist: `setViewModeDisconnect` meldet es vor dem Umstellen. Scheitert es, muss die
 * Engine trotzdem weiter umstellen können.
 */
export const keepInput = (endInput: () => void): void => {
  try {
    endInput();
  } catch (error) {
    console.error(error);
  }
};

/** Was auf `asc_onError` folgt: Ein kritischer Fehler beendet das Öffnen, ein Ausfall die Eingabe. */
export const engineErrorHandler =
  (onFailure: (message: string) => void, endInput: () => void) =>
  (id: number, level: number): void => {
    if (level === CRITICAL_ERROR_LEVEL) onFailure(`The engine reported error ${id}.`);
    if (id === EDITING_ERROR) keepInput(endInput);
  };
