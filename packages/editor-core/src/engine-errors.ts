import type { CommonEventArgs, EngineApiBase, EngineWindow } from "./engine-types";
import { EDITING_ERROR } from "./events";
import { followLocks } from "./lost-locks";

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
const keepInput = (endInput: () => void): void => {
  try {
    endInput();
  } catch (error) {
    console.error(error);
  }
};

/** Was auf `asc_onError` folgt: Ein kritischer Fehler beendet das Öffnen, ein Ausfall die Eingabe. */
const engineErrorHandler =
  (onFailure: (message: string) => void, endInput: () => void) =>
  (id: number, level: number): void => {
    if (level === CRITICAL_ERROR_LEVEL) onFailure(`The engine reported error ${id}.`);
    if (id === EDITING_ERROR) keepInput(endInput);
  };

type InputEnd = {
  onFailure: (message: string) => void;
  endInput: () => void;
  /** document.ts `EditorBinding`. */
  leavesInputWhenLost?: boolean | undefined;
};

/** Übernimmt, was gerade getippt wird, bevor die Engine nichts mehr annimmt: bei Ausfall, Abriss und Ende. */
export const takeOverInput = (
  win: EngineWindow,
  api: EngineApiBase<CommonEventArgs>,
  { onFailure, endInput, leavesInputWhenLost }: InputEnd,
): void => {
  const locks = followLocks(api);
  const takeOver = () => locks.takeOver(endInput);
  api.asc_registerCallback("asc_onError", engineErrorHandler(onFailure, takeOver));
  api.asc_registerCallback("asc_onCoAuthoringDisconnect", () => keepInput(takeOver));
  api.asc_registerCallback("asc_onStartAction", (_type, id) => {
    if (leavesInputWhenLost && id === win.Asc.c_oAscAsyncAction.Disconnect) keepInput(takeOver);
  });
};
