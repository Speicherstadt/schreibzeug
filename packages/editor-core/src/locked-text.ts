import { isCommand, letterOf } from "./held-clipboard";

/**
 * Tippen, wo die Sperre gerade jemand anderem gehört (#574, #610).
 *
 * Mit Enter oder „Fett“ gehört ein Absatz einer Person, bis ihr Speichern bei den anderen übernommen ist.
 * So lange verwirft deren Engine dort ohne ein Wort, was sie tippen (word/Editor/Document.js EnterText,
 * common/editorscommon.js CLock.Check). In einer Präsentation gilt die Sperre für das ganze Textfeld, aber
 * nur für Formate: Buchstaben, Enter, Rücktaste und Entf prüfen sie im schnellen Modus nicht
 * (slide/Editor/Format/Presentation.js OnKeyDown, EnterText, common/Drawings/CommonController.js remove).
 */

/** common/editorscommon.js CLock */
type Lock = { Is_Locked(): boolean; Set_Type(type: number, redraw: boolean): void };
type Lockable = { Lock?: Lock };
type Neighbour = Lockable & { IsParagraph?(): boolean };

/** word/Editor/Paragraph.js */
type Paragraph = Lockable & {
  IsCursorAtBegin?(): boolean;
  IsCursorAtEnd?(): boolean;
  Get_DocumentPrev?(): Neighbour | null;
  Get_DocumentNext?(): Neighbour | null;
};

/** word/Editor/Document.js oder slide/Editor/Format/Presentation.js */
type LogicDocument = {
  IsSelectionUse?(): boolean;
  GetCurrentParagraph?(ignoreSelection: false, asArray: true): Paragraph[];
  GetCurrentSlide?(): { deleteLock?: Lockable } | null;
  GetCurrentController?(): {
    selectedObjects: Lockable[];
    getTargetDocContent(checkExtents: false, orTable: true): unknown;
  } | null;
};

export type LockedTextApi = { WordControl?: { m_oLogicDocument?: unknown } };

/** Text ohne Taste, etwa von einer Bildschirmtastatur, oder die Taste. */
export type Input = "text" | KeyboardEvent;

const foreign = (items: readonly (Lockable | undefined)[]) =>
  items.flatMap((item) => (item?.Lock?.Is_Locked() ? [item.Lock] : []));

/**
 * Fett, kursiv, unterstrichen, Ausrichtung, durchgestrichen, hoch- und tiefgestellt, Schriftgröße. Andere
 * Kürzel warten nicht, denn die meisten hängen nicht am Absatz (speichern, suchen, neue Folie).
 */
const FORMAT_KEYS = "biuelrj5.,<>[]";

const isFormat = (event: KeyboardEvent) =>
  isCommand(event) &&
  [...event.key].length === 1 &&
  (FORMAT_KEYS.includes(letterOf(event)) || FORMAT_KEYS.includes(event.key));

/** Tasten, die den Text ändern; die mittleren drei kommen von Eingabemethoden und Bildschirmtastaturen. */
const EDITING_KEYS = ["Enter", "Backspace", "Delete", "Tab", "Process", "Unidentified", "Dead"];

const isEditing = (event: KeyboardEvent) =>
  EDITING_KEYS.includes(event.key) || isFormat(event) || ([...event.key].length === 1 && !isCommand(event));

/**
 * Welche Absätze die Engine am Cursor für eine Taste prüft (word/Editor/Paragraph.js Document_Is_SelectionLocked):
 * Rücktaste und Entf am Rand verbinden zwei. Enter am Ende braucht in einem fremden Absatz keine Sperre
 * (word/Editor/Document.js controller_IsSelectionLocked), bekäme sie nach der Freigabe aber nicht. Zeilen- und
 * Seitenumbruch brauchen eine; ohne sie machte die Engine ein Enter daraus.
 */
const checkedFor = (paragraph: Paragraph, event: KeyboardEvent): Lockable[] => {
  const { key, shiftKey, ctrlKey, metaKey } = event;
  const isPlainEnter = key === "Enter" && !shiftKey && !ctrlKey && !metaKey;
  if (isPlainEnter && paragraph.IsCursorAtEnd?.()) return [];
  const before = key === "Backspace" && paragraph.IsCursorAtBegin?.() ? paragraph.Get_DocumentPrev?.() : null;
  const after = key === "Delete" && paragraph.IsCursorAtEnd?.() ? paragraph.Get_DocumentNext?.() : null;
  return [before, after, paragraph].flatMap((each) =>
    each === paragraph || each?.IsParagraph?.() ? [each] : [],
  );
};

/** Die fremden Sperren, wegen denen die Engine die Eingabe jetzt verwürfe. */
const locksAgainst = (api: LockedTextApi, input: Input): Lock[] => {
  const text = api.WordControl?.m_oLogicDocument as LogicDocument | null | undefined;
  if (!text) return [];
  if (!text.GetCurrentSlide) {
    if (input !== "text" && !isEditing(input)) return [];
    const paragraphs = text.GetCurrentParagraph?.(false, true) ?? [];
    const [cursorIn] = text.IsSelectionUse?.() ? [] : paragraphs;
    return foreign(cursorIn && input !== "text" ? checkedFor(cursorIn, input) : paragraphs);
  }
  if (input === "text" || !isFormat(input)) return [];
  const controller = text.GetCurrentController?.();
  // Ein ausgewähltes Objekt ohne Cursor darin ist kein Text.
  if (!controller?.getTargetDocContent(false, true)) return [];
  return foreign([...controller.selectedObjects, text.GetCurrentSlide()?.deleteLock]);
};

/** Ob die Stelle, für die die Eingabe ist, gerade jemand anderem gehört. */
export const isTextLocked = (api: LockedTextApi, input: Input): boolean =>
  locksAgainst(api, input).length > 0;

/** common/editorscommon.js `c_oAscLockTypes.kLockTypeNone` */
const LOCK_NONE = 1;

/** Gibt die Stelle nur in dieser Kopie frei. Kommt die fremde Änderung doch noch, übernimmt die Engine sie wie sonst. */
export const freeText = (api: LockedTextApi, input: Input): void => {
  for (const lock of locksAgainst(api, input)) lock.Set_Type(LOCK_NONE, false);
};

/** Wie oft nachgesehen wird, ob die Stelle wieder frei ist; die Engine meldet es nicht immer. */
const FREE_AGAIN_MS = 40;

/**
 * So lange wartet eine Eingabe höchstens. Mit einer Sekunde Verzögerung je Richtung dauert eine Sperre rund
 * 4 s; reißt die Leitung der anderen Person ab, ohne dass es jemand merkt, bleibt sie minutenlang stehen.
 */
const WAIT_LIMIT_MS = 10_000;

/**
 * Sieht nach, solange der Anfang der Schlange (`first`) auf eine fremde Stelle wartet, und gibt sie nach der
 * Frist in dieser Kopie frei: Klicks und Pfeiltasten warten mit, und der Text soll nicht verloren gehen.
 * `isStuck` ist `null`, solange die Engine etwas übernimmt; dann gilt weiter, was vorher galt.
 */
export const watchLockedText = (retry: () => void, free: () => void) => {
  const state = { stuck: false, timer: false, first: undefined as object | undefined, since: 0 };
  return (isStuck: boolean | null, first?: object) => {
    state.stuck = isStuck ?? state.stuck;
    if (first !== state.first) Object.assign(state, { first, since: Date.now() });
    if (!state.stuck || state.timer) return;
    state.timer = true;
    setTimeout(() => {
      state.timer = false;
      if (state.stuck && Date.now() - state.since >= WAIT_LIMIT_MS) free();
      retry();
    }, FREE_AGAIN_MS);
  };
};
