import type { CellEngineApi, CellWindow, SlideWindow } from "./engine-types";
import type { PdfEngineApi, PdfSelection, PdfShortcut, PdfWindow } from "./pdf-types";

/**
 * Welche Tastenkürzel der Engine Schreibzeug wieder herausnimmt oder zeitweise ruhen lässt.
 * document.ts füllt die Tabelle in jedem Editor mit den Vorgaben (`asc_resetAllShortcutTypes`); frei
 * sind dort nur die Aktionen aus `c_oAscUnlockedShortcutActionTypes` (word/Editor/Shortcuts.js, auch
 * für PDFs, slide/Editor/Shortcuts.js, cell/model/Shortcuts.js).
 */

type ShortcutTable = Pick<CellEngineApi, "getShortcut">;

type EditableTable = ShortcutTable & Pick<CellEngineApi, "canEdit">;

type PdfShortcutTable = ShortcutTable &
  Pick<PdfEngineApi, "asc_removeShortcuts"> & {
    getPDFDoc(): { GetController(): Pick<PdfSelection, "selectedObjects"> };
  };

/**
 * Lässt Kürzel ruhen, solange `resting` gilt: Die Engine schlägt jede Taste mit `getShortcut` nach
 * (common/apiBase.js), 0 heißt kein Kürzel.
 */
const restWhile = (api: ShortcutTable, actions: number[], resting: () => boolean): void => {
  const lookUp = api.getShortcut.bind(api);
  api.getShortcut = (event) => {
    const found = lookUp(event);
    return actions.includes(found) && resting() ? 0 : found;
  };
};

/**
 * Zwei Kürzel prüfen in der Präsentation das Recht zu bearbeiten nicht (slide/Editor/Format/
 * Presentation.js OnKeyDown): Strg+Alt+E setzt ein €, Strg+E legt einen leeren Schritt an. Gefragt
 * wird bei jedem Tastendruck: Nach einem eigenen Fehler stellt die Engine auch bei jemandem, der
 * bearbeiten darf, auf „nur ansehen“ (common/apiBase.js sendUnhandledError), und was dann noch in
 * die Folie käme, speicherte niemand.
 */
export const restSlideShortcuts = (
  api: EditableTable,
  { c_oAscPresentationShortcutType: action }: SlideWindow["Asc"],
): void => restWhile(api, [action.EuroSign, action.CenterPara], () => !api.canEdit());

/**
 * F9 und Umschalt+F9 rechnen neu und ändern damit die Datei, ohne das Recht zu prüfen
 * (cell/view/EventsController.js executeShortcut); `asc_calculate` in cell/api.js prüft es. Nach
 * einem Fehler der Engine (wie oben) speicherte die App die Tabelle danach alle paar Sekunden neu.
 */
export const restCellShortcuts = (
  api: EditableTable,
  { c_oAscSpreadsheetShortcutType: action }: CellWindow["Asc"],
): void => restWhile(api, [action.RecalculateAll, action.RecalculateActiveSheet], () => !api.canEdit());

/** Kürzel für Schrift und Absatz (pdf/src/document.js executeShortcut). */
const PDF_FORMATTING: PdfShortcut[] = [
  "Bold",
  "Italic",
  "Underline",
  "Strikeout",
  "Superscript",
  "Subscript",
  "IncreaseFontSize",
  "DecreaseFontSize",
  "LeftPara",
  "CenterPara",
  "RightPara",
  "JustifyPara",
];

/**
 * Im PDF bleiben die Seiten, wie sie sind (pdf.ts contentReady). Alt+= setzt trotzdem eine Formel
 * auf die Seite (pdf/src/document.js AddToParagraph prüft die Einschränkung nicht).
 *
 * In einem Formularfeld wirft die Engine bei Schrift, Absatz und Einzug einen Fehler und trennt die
 * Verbindung (pdf/src/GraphicObjects.js applyTextFunction und applyDocContentFunction rufen
 * `checkEditTextStyle`, das ein Feld nicht hat). Einzüge gibt es sonst nur in Text der Seite
 * (IncreaseDecreaseIndent), sie fallen ganz weg. Schrift und Absatz gelten in Textfeldern zum
 * Anmerken und ruhen, solange ein Formularfeld ausgewählt ist. `activeForm` reicht dafür nicht:
 * Nach Strg+Y ist es leer, das Feld aber noch ausgewählt (pdf/src/document.js DoRedo).
 */
export const removePdfShortcuts = (
  api: PdfShortcutTable,
  { c_oAscDocumentShortcutType: action }: PdfWindow["Asc"],
): void => {
  api.asc_removeShortcuts(null, [action.InsertEquation, action.Indent, action.UnIndent]);
  const inFormField = () =>
    api
      .getPDFDoc()
      .GetController()
      .selectedObjects.some((selected) => selected.IsForm());
  restWhile(
    api,
    PDF_FORMATTING.map((name) => action[name]),
    inFormField,
  );
};
