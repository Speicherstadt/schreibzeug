import type { CommonEventArgs, EngineApiBase, EngineWindow, FontLoader } from "./engine-types";
import { EDITING_ERROR } from "./events";
import { followLocks } from "./lost-locks";

/** common/errorCodes.js `LoadingFontError`: eine Schriftdatei kam auch beim dritten Versuch nicht. */
const FONT_ERROR = -26;

/** So oft versucht es die Engine (common/Drawings/Externals.js CFontFileLoader `GetMaxLoadingCount`). */
const FONT_ATTEMPTS = 3;

/** common/Drawings/Externals.js CFontFileLoader: aufgegeben, die Engine wartet nicht mehr darauf. */
const GIVEN_UP = 1;

/**
 * Unser „Arial“: Ohne diese Schrift öffnet kein Editor (common/GlobalLoaders.js LoadDocumentFonts,
 * cell/model/Workbook.js _generateFontMap, pdf/src/document.js checkDefaultFonts).
 */
const STAND_IN = "Liberation Sans";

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

/**
 * Gibt die Schriften auf, die nicht laden. Die Engine meldet den Fehler, lässt die Datei aber auf „lädt“
 * stehen und wartet ohne Ende (common/GlobalLoaders.js check_loaded_list): So lange nimmt sie keine Taste
 * an, und schon ein kurzer Aussetzer des Netzes beim ersten „ sperrte das Dokument bis zum Neuladen. Danach
 * zeichnet sie mit einem Ersatz. Ohne ihn setzt sie manche Wörter fast ohne Breite, und die Buchstaben
 * liegen übereinander, auch im PDF. Zeichen, die auch dem Ersatz fehlen, stehen als Kästchen da; im PDF
 * können sie fehlen. Der Ersatz ist die einzige Schrift in seiner Datei: An einer anderen Stelle, wie sie
 * etwa für SimSun gilt, fände die Engine dort keine (common/libfont/manager.js openFont). Nur normale
 * Schnitte liegen bei uns an einer anderen als der ersten Stelle (AllFonts.js).
 * Schriften aus einem PDF selbst zählen ihre Versuche nicht, die Engine gibt sie von sich aus auf.
 */
const giveUpFonts = ({ fontFiles, fontInfos, map_font_index }: FontLoader): void => {
  const standIn = fontFiles[fontInfos[map_font_index[STAND_IN] ?? -1]?.indexR ?? -1]?.stream_index ?? -1;
  for (const file of fontFiles) {
    if (file.Status === GIVEN_UP || (file.LoadingCounter ?? 0) < FONT_ATTEMPTS) continue;
    file.Status = GIVEN_UP;
    file.stream_index = standIn;
  }
  for (const info of fontInfos) if (fontFiles[info.indexR]?.Status === GIVEN_UP) info.faceIndexR = 0;
};

/**
 * Was auf `asc_onError` folgt: Ein kritischer Fehler beendet das Öffnen, ein Ausfall die Eingabe, und ohne
 * eine Schrift, die nicht lädt, geht es weiter. Nicht beim Öffnen: Das ist dann gescheitert, und die Engine
 * zeigte das Dokument trotzdem, zum Tippen, aber ohne „Speichern“.
 */
const engineErrorHandler =
  (
    onFailure: (message: string) => void,
    endInput: () => void,
    isOpen: () => boolean,
    win: Pick<EngineWindow, "AscCommon">,
  ) =>
  (id: number, level: number): void => {
    if (level === CRITICAL_ERROR_LEVEL) onFailure(`The engine reported error ${id}.`);
    if (id === EDITING_ERROR) keepInput(endInput);
    if (id === FONT_ERROR && isOpen()) giveUpFonts(win.AscCommon.g_font_loader);
  };

type InputEnd = {
  onFailure: (message: string) => void;
  endInput: () => void;
  /** Ob das Dokument schon offen ist (document.ts). */
  isOpen: () => boolean;
  /** document.ts `EditorBinding`. */
  binding: { leavesInputWhenLost?: boolean };
};

/** Übernimmt, was gerade getippt wird, bevor die Engine nichts mehr annimmt: bei Ausfall, Abriss und Ende. */
export const takeOverInput = (
  win: Pick<EngineWindow, "Asc" | "AscCommon">,
  api: EngineApiBase<CommonEventArgs>,
  { onFailure, endInput, isOpen, binding }: InputEnd,
): void => {
  const locks = followLocks(api);
  const takeOver = () => locks.takeOver(endInput);
  api.asc_registerCallback("asc_onError", engineErrorHandler(onFailure, takeOver, isOpen, win));
  // Die Frage stellt hier niemand, und die Engine wartet auf die Antwort, bis die Zeit zum Öffnen um ist (document.ts).
  api.asc_registerCallback("asc_onAdvancedOptions", () => onFailure("The document needs a password."));
  api.asc_registerCallback("asc_onCoAuthoringDisconnect", () => keepInput(takeOver));
  api.asc_registerCallback("asc_onStartAction", (_type, id) => {
    if (binding.leavesInputWhenLost && id === win.Asc.c_oAscAsyncAction.Disconnect) keepInput(takeOver);
  });
};
