import type { GlobalLock } from "./relay-lock";

/**
 * Zu zweit nimmt die Engine Gesendetes erst beim nächsten Speichern zurück: Sie sperrt (`Set_GlobalLock`
 * zählt mit), merkt es mit `forceSaveUndoRequest` vor, übernimmt beim Speichern zuerst fremde Änderungen,
 * gibt eine Sperre frei und ruft `Undo` (word/api.js, slide/api.js, cell/api.js `_onSaveCallbackInner`).
 * Fehlen für die fremden Änderungen Schriften, sperrt sie bis dahin ein zweites Mal
 * (common/CollaborativeEditingBase.js `OnStart_Load_Objects`). Dann kehrt `Undo` still zurück, nichts
 * beendet das Speichern, `canSave` bleibt false, und die Engine sendet nie wieder etwas (#497).
 *
 * Deshalb beendet der Editor ein solches Speichern, wie es die Engine bei einer langen Aktion tut
 * (common/apiBase.js `_onSaveCallback`), und merkt das Zurücknehmen neu vor. Das geschieht in dem
 * Moment, in dem die Sperre ganz frei wird: Käme vorher eine neue Eingabe, nähme `Undo` die falsche zurück.
 */
type UndoApi = {
  CoAuthoringApi: { unSaveLock(): void };
  forceSaveUndoRequest?: boolean;
};

export type CollaborativeUndo = GlobalLock & { Undo(): void };

export const retryBlockedUndo = (api: UndoApi, editing: CollaborativeUndo | undefined): void => {
  if (!editing) return;
  const { Undo: undo, Set_GlobalLock: setLock } = editing;
  const state = { isBlocked: false };
  editing.Undo = () => {
    if (!editing.Get_GlobalLock()) return undo.call(editing);
    state.isBlocked = true;
    api.CoAuthoringApi.unSaveLock();
  };
  editing.Set_GlobalLock = (isLocked) => {
    setLock.call(editing, isLocked);
    if (!state.isBlocked || editing.Get_GlobalLock()) return;
    state.isBlocked = false;
    // Wie Document_Undo in Text und Präsentation und undo in der Tabelle.
    setLock.call(editing, true);
    api.forceSaveUndoRequest = true;
  };
};
