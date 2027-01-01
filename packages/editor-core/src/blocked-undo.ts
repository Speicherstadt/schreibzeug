import type { SentSteps } from "./own-changes";
import type { GlobalLock } from "./relay-lock";

type Selectable = { RemoveSelection(): void };

/** word/Editor/Table.js, in Text und Präsentation. */
type Table = Selectable & {
  TableGrid: unknown[];
  Selection: { Use: boolean };
  Content: { Content: { Content: Selectable }[] }[];
  CurCell?: { Index: number; Row: { Index: number }; GetVMerge(): number } | null;
  /** Die sichtbare Zelle einer senkrecht verbundenen. */
  GetStartMergedCell(
    cell: number,
    row: number,
  ): {
    Content: { MoveCursorToEndPos(isAdding: false): void; SetThisElementCurrent(isUpdating: true): void };
  } | null;
};

/** word/Editor/Document.js, DocumentContent.js: Absätze und Tabellen untereinander. */
type TextContent = Selectable & {
  Selection: { Use: boolean; StartPos: number; EndPos: number };
  Content: Partial<Table>[];
};

type UndoDocument = {
  /** word/Editor/Document.js: der Text, in dem gearbeitet wird, auch in Kopfzeile, Fußnote oder Textfeld. */
  Controller?: { GetCurrentTopDocContent?(): TextContent | null };
  /** word/Editor/Document.js: die innerste Tabelle, in der der Cursor steht. */
  GetCurrentTable?(): Table | null;
  /** slide/Editor/Format/Presentation.js: was auf der Folie bearbeitet wird; mit `orTable` die Tabelle selbst. */
  GetCurrentController?(): {
    getTargetDocContent?(updateHistory: false, orTable: true): Partial<Table> | null;
  } | null;
};

const isTable = (content: Partial<Table> | null | undefined): content is Table =>
  content?.TableGrid !== undefined;

/** Die Tabelle, in der der Cursor steht oder alles Ausgewählte liegt. */
const currentTable = (document: UndoDocument | null | undefined): Table | null => {
  const onSlide = document?.GetCurrentController?.()?.getTargetDocContent?.(false, true);
  return document?.GetCurrentTable?.() ?? (isTable(onSlide) ? onSlide : null);
};

/** Die Tabelle, in der eine Auswahl von außerhalb anfängt oder aufhört; eine in einem Inhaltssteuerelement nicht. */
const reachedTable = (content: TextContent | null | undefined): Table | null => {
  if (!content?.Selection?.Use) return null;
  const { StartPos, EndPos } = content.Selection;
  return [content.Content[StartPos], content.Content[EndPos]].find(isTable) ?? null;
};

/** Hebt eine Auswahl auf, die in eine Tabelle reicht, auch die in den Zellen; jede andere bleibt. */
const dropTableSelection = (document: UndoDocument | null | undefined): void => {
  const content = document?.Controller?.GetCurrentTopDocContent?.();
  const table = currentTable(document) ?? reachedTable(content);
  if (!table?.Selection.Use) return;
  (content ?? table).RemoveSelection();
  // RemoveSelection räumt nur in den gerade ausgewählten Zellen auf. „Zeile oberhalb“ und „Spalte links
  // einfügen“ wählen die neuen aus und lassen die alten in sich ausgewählt: Das nächste Zeichen ersetzte sie.
  for (const row of table.Content) for (const cell of row.Content) cell.Content.RemoveSelection();
};

/** word/Editor/Table.js vmerge_Continue: Eine senkrecht verbundene Zelle darüber verdeckt diese. */
const VMERGE_CONTINUE = 2;

/** Geht die Zelle mit dem Cursor, setzt die Engine ihn daneben, auch in eine verdeckte: Text dort sähe niemand. */
const leaveCoveredCell = (document: UndoDocument | null | undefined): void => {
  const table = currentTable(document);
  const cell = table?.CurCell;
  if (!table || cell?.GetVMerge() !== VMERGE_CONTINUE) return;
  const visible = table.GetStartMergedCell(cell.Index, cell.Row.Index)?.Content;
  visible?.MoveCursorToEndPos(false);
  visible?.SetThisElementCurrent(true);
};

/**
 * Zu zweit nimmt die Engine Gesendetes erst beim nächsten Speichern zurück: Sie sperrt (`Set_GlobalLock`
 * zählt mit; in der Tabelle tut es nichts), merkt es mit `forceSaveUndoRequest` vor, übernimmt beim Speichern zuerst fremde Änderungen,
 * gibt eine Sperre frei und ruft `Undo` (word/api.js, slide/api.js, cell/api.js `_onSaveCallbackInner`).
 * Fehlen für die fremden Änderungen Schriften oder Bilder, geht das schief:
 *
 * - Text, Präsentation und PDF sperren bis dahin ein zweites Mal (common/CollaborativeEditingBase.js
 *   `OnStart_Load_Objects`). `Undo` kehrt still zurück, nichts beendet das Speichern, `canSave` bleibt
 *   false, und die Engine sendet nie wieder etwas (#497).
 * - Die Tabelle schreibt nichts mit, bis das Speichern sendet oder die Schriften da sind (cell/model/Workbook.js
 *   `DeserializeHistory`). Sie nimmt nur in der eigenen Kopie zurück, und die anderen erfahren es nie.
 *
 * Deshalb beendet der Editor ein solches Speichern und merkt das Zurücknehmen neu vor, sobald es geht:
 *
 * - Text, Präsentation und PDF, wie es die Engine bei einer langen Aktion tut (common/apiBase.js
 *   `_onSaveCallback`), und neu vor in dem Moment, in dem die Sperre ganz frei wird: Käme vorher eine neue
 *   Eingabe, nähme `Undo` die falsche zurück.
 * - Die Tabelle mit `sendChanges`, wie jedes andere Speichern: Es leert den Verlauf und schaltet ihn damit
 *   wieder ein (cell/model/History.js `Clear`). Sonst erführen die anderen nicht, was die Person beim Laden
 *   über Knöpfe und Menüs tut. Gespeichert wird erst wieder, wenn die Schriften da sind (cell/api.js
 *   `_saveCheck`).
 *
 * Die Tabelle nimmt inzwischen neue Eingaben an, sendet mit dem Zurücknehmen aber nur dieses und verwirft
 * den Rest (cell/api.js `_onSaveChanges`, cell/model/CollaborativeEditing.js `sendChanges`). Gibt es schon
 * Neues, geht es vor, und das Zurücknehmen entfällt: Der alte Wert bleibt bei allen stehen.
 *
 * Danach stellt die Engine die Auswahl wieder her. Waren Zellen oder Text in Zellen ausgewählt, die es nicht
 * mehr gibt, etwa nach „Spalte einfügen“, kann sie dabei werfen (word/Editor/Table.js `SetContentSelection`
 * nimmt die Nummer der Spalte für die der Zeile), die Vormerkung bleibt stehen, und das nächste Speichern
 * nimmt noch etwas zurück (#579). Deshalb hebt der Editor eine Auswahl, die in eine Tabelle reicht, vorher auf
 * und löscht die Vormerkung auch nach einem Fehler.
 */
type UndoApi = {
  CoAuthoringApi: { unSaveLock(): void };
  forceSaveUndoRequest?: boolean;
  asc_Save(isAutoSave: boolean): unknown;
  /** Text und Präsentation; die Tabelle hat es nicht. */
  WordControl?: { m_oLogicDocument?: UndoDocument | null };
  /** Alle 40 ms, solange nichts gespeichert wird (common/apiBase.js `_autoSave`). */
  _autoSaveInner(): void;
  /** Nur in Tabellen: ob gerade eine Zelle offen ist. */
  asc_getCellEditMode?(): boolean;
  /** Nur in Tabellen: Eigenes, das noch zu senden ist, seit fremde Änderungen den Verlauf geleert haben. */
  wbModel?: { aCollaborativeActions: unknown[] };
  /** Nur in Tabellen (cell/model/CollaborativeEditing.js). */
  collaborativeEditing?: { sendChanges(isUserSave: boolean, isAfterAskSave: true): void };
};

export type CollaborativeUndo = GlobalLock & { Undo(): void; Is_SingleUser(): boolean };

/** word/Editor/History.js, cell/model/History.js */
export type SendingHistory = SentSteps & {
  /** Ob die Engine Änderungen zum Senden mitschreibt. */
  Is_On(): boolean;
  /** Ob es Ungesendetes gibt; `true`: gemessen am letzten Senden, nicht am Speichern von Hand. */
  Have_Changes(isSinceSending: true): boolean;
};

export const retryBlockedUndo = (
  api: UndoApi,
  editing: CollaborativeUndo | undefined,
  /** Im PDF wechselt der Verlauf. */
  history: () => Pick<SendingHistory, "Is_On" | "Have_Changes">,
): void => {
  if (!editing) return;
  const { Undo: undo, Set_GlobalLock: setLock } = editing;
  const { _autoSaveInner: autoSave } = api;
  const state = { isBlocked: false };
  const canUndo = () => !editing.Get_GlobalLock() && history().Is_On();
  const requestAgain = () => {
    if (!state.isBlocked || !canUndo()) return;
    state.isBlocked = false;
    // Wie Document_Undo in Text und Präsentation und undo in der Tabelle.
    setLock.call(editing, true);
    api.forceSaveUndoRequest = true;
  };
  const hasNewCells = () =>
    api.wbModel !== undefined &&
    (history().Have_Changes(true) || api.wbModel.aCollaborativeActions.length > 0);
  const takeBack = () => {
    const document = api.WordControl?.m_oLogicDocument;
    try {
      dropTableSelection(document);
      undo.call(editing);
      leaveCoveredCell(document);
    } finally {
      api.forceSaveUndoRequest = false;
    }
  };
  editing.Undo = () => {
    const isOvertaken = hasNewCells();
    if (canUndo() && !isOvertaken) {
      takeBack();
      return;
    }
    state.isBlocked = !isOvertaken;
    if (api.collaborativeEditing) api.collaborativeEditing.sendChanges(false, true);
    else api.CoAuthoringApi.unSaveLock();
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
