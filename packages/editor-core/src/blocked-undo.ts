import type { GlobalLock } from "./relay-lock";

/**
 * Zu zweit nimmt die Engine Gesendetes erst beim nächsten Speichern zurück: Sie sperrt (`Set_GlobalLock`
 * zählt mit), merkt es mit `forceSaveUndoRequest` vor, übernimmt beim Speichern zuerst fremde Änderungen,
 * gibt eine Sperre frei und ruft `Undo` (word/api.js, slide/api.js, cell/api.js `_onSaveCallbackInner`).
 * Fehlen für die fremden Änderungen Schriften oder Bilder, geht das schief:
 *
 * - Text, Präsentation und PDF sperren bis dahin ein zweites Mal (common/CollaborativeEditingBase.js
 *   `OnStart_Load_Objects`). `Undo` kehrt still zurück, nichts beendet das Speichern, `canSave` bleibt
 *   false, und die Engine sendet nie wieder etwas (#497).
 * - Die Tabelle schreibt bis dahin nichts mit (cell/model/Workbook.js `DeserializeHistory`). Sie nimmt nur
 *   in der eigenen Kopie zurück, und die anderen erfahren es nie.
 *
 * Deshalb beendet der Editor ein solches Speichern, wie es die Engine bei einer langen Aktion tut
 * (common/apiBase.js `_onSaveCallback`), und merkt das Zurücknehmen neu vor, sobald es geht. In Text und
 * Präsentation in dem Moment, in dem die Sperre ganz frei wird: Käme vorher eine neue Eingabe, nähme
 * `Undo` die falsche zurück.
 */
type UndoApi = {
  CoAuthoringApi: { unSaveLock(): void };
  forceSaveUndoRequest?: boolean;
  asc_Save(isAutoSave: boolean): unknown;
  /** Alle 40 ms, solange nichts gespeichert wird (common/apiBase.js `_autoSave`). */
  _autoSaveInner(): void;
  /** Nur in Tabellen: ob gerade eine Zelle offen ist. */
  asc_getCellEditMode?(): boolean;
};

export type CollaborativeUndo = GlobalLock & { Undo(): void; Is_SingleUser(): boolean };

export const retryBlockedUndo = (
  api: UndoApi,
  editing: CollaborativeUndo | undefined,
  /** Ob die Engine Änderungen zum Senden mitschreibt (word/Editor/History.js, cell/model/History.js `Is_On`). */
  isRecording: () => boolean,
): void => {
  if (!editing) return;
  const { Undo: undo, Set_GlobalLock: setLock } = editing;
  const { _autoSaveInner: autoSave } = api;
  const state = { isBlocked: false };
  const canUndo = () => !editing.Get_GlobalLock() && isRecording();
  const requestAgain = () => {
    if (!state.isBlocked || !canUndo()) return;
    state.isBlocked = false;
    // Wie Document_Undo in Text und Präsentation und undo in der Tabelle.
    setLock.call(editing, true);
    api.forceSaveUndoRequest = true;
  };
  editing.Undo = () => {
    if (canUndo()) return undo.call(editing);
    state.isBlocked = true;
    api.CoAuthoringApi.unSaveLock();
  };
  editing.Set_GlobalLock = (isLocked) => {
    setLock.call(editing, isLocked);
    requestAgain();
  };
  api._autoSaveInner = () => {
    requestAgain();
    // Allein speichert die Engine nur eigene Änderungen und ließe die Vormerkung und die Sperre stehen.
    if (api.forceSaveUndoRequest && editing.Is_SingleUser() && !api.asc_getCellEditMode?.())
      api.asc_Save(true);
    else autoSave.call(api);
  };
};
