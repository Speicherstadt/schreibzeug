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
type Lock = {
  Is_Locked(): boolean;
  Set_Type(type: number, redraw: boolean): void;
  Check?(id: string): void;
};
type Lockable = { Lock?: Lock };
type Neighbour = Lockable & { IsParagraph?(): boolean };

/** word/Editor/Paragraph.js */
type Paragraph = Lockable & {
  IsCursorAtBegin?(): boolean;
  IsCursorAtEnd?(): boolean;
  IsSelectionFromStart?(): boolean;
  /** Ob auch das Absatzende ausgewählt ist. */
  IsSelectionToEnd?(): boolean;
  Get_DocumentPrev?(): Neighbour | null;
  Get_DocumentNext?(): Neighbour | null;
};

/** word/Editor/Document.js oder slide/Editor/Format/Presentation.js */
type LogicDocument = {
  IsSelectionUse?(): boolean;
  /** false auch, wenn ein Bild oder Textfeld als Ganzes ausgewählt ist. */
  IsTextSelectionUse?(): boolean;
  RemoveSelection?(): void;
  /** word/Editor/Document.js; `null`, wenn etwas anderes als Text ausgewählt ist. */
  GetSelectedText?(isCleared: false): string | null;
  /** word/Editor/Document.js: worin der Cursor steht. */
  GetDocPosType?(): number;
  HdrFtr?: Lockable;
  /** word/Editor/GraphicObjects/GraphicObjects.js: was ausgewählt ist, auch das Textfeld um den Cursor; gesperrt ist sein `parent`. */
  DrawingObjects?: {
    selectedObjects: { parent?: Lockable }[];
    getTargetDocContent?(): { RemoveSelection?(): void } | null;
  };
  /** common/CollaborativeEditingBase.js: Danach fragt die Engine das Relay nach `id`, wenn sie es für die Eingabe tut. */
  CollaborativeEditing?: { Add_CheckLock(id: string): void };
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

/** Nur im Text: Einzug, Formate löschen und geschütztes Leerzeichen, geschützter Bindestrich (word/Editor/Shortcuts.js). */
const TEXT_KEYS = "m _";

const isShortcut = (event: KeyboardEvent, keys: string) =>
  isCommand(event) &&
  [...event.key].length === 1 &&
  (keys.includes(letterOf(event)) || keys.includes(event.key));

const isFormat = (event: KeyboardEvent) => isShortcut(event, FORMAT_KEYS);

/** Tasten, die den Text ändern; die letzten drei kommen von Eingabemethoden und Bildschirmtastaturen. */
const EDITING_KEYS = ["Enter", "Backspace", "Delete", "Tab", "Process", "Unidentified", "Dead"];

const isEditing = (event: KeyboardEvent) =>
  EDITING_KEYS.includes(event.key) ||
  isShortcut(event, FORMAT_KEYS + TEXT_KEYS) ||
  ([...event.key].length === 1 && !isCommand(event));

/**
 * Rücktaste und Entf am Rand: Sie verbinden den Absatz mit dem daneben oder nehmen ihn ganz weg, vor einer Tabelle
 * auch in deren erste Zelle (word/Editor/DocumentContentBase.js private_Remove).
 */
const reachesOut = (paragraph: Paragraph, { key }: Pick<KeyboardEvent, "key">): boolean =>
  (key === "Backspace" && paragraph.IsCursorAtBegin?.() === true) ||
  (key === "Delete" && paragraph.IsCursorAtEnd?.() === true);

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
  const isBackspace = key === "Backspace";
  const neighbour = reachesOut(paragraph, event)
    ? (isBackspace ? paragraph.Get_DocumentPrev : paragraph.Get_DocumentNext)?.call(paragraph)
    : null;
  return neighbour?.IsParagraph?.() ? [neighbour, paragraph] : [paragraph];
};

/** word/Editor/Document.js `docpostype_HdrFtr` */
const IN_HEADER_FOOTER = 2;

/**
 * Was die Engine um den Absatz herum zusätzlich prüft: Alle Kopf- und Fußzeilen haben zusammen eine Sperre
 * (word/Editor/HeaderFooter.js Document_Is_SelectionLocked), ein Textfeld hat seine eigene
 * (word/Editor/GraphicObjects/GraphicObjects.js documentIsSelectionLocked).
 */
const around = (text: LogicDocument): (Lockable | undefined)[] => [
  ...(text.GetDocPosType?.() === IN_HEADER_FOOTER ? [text.HdrFtr] : []),
  ...(text.DrawingObjects?.selectedObjects.map(({ parent }) => parent) ?? []),
];

const documentOf = (api: LockedTextApi) =>
  api.WordControl?.m_oLogicDocument as LogicDocument | null | undefined;

/**
 * Ob Rücktaste oder Entf hier Absätze verbindet oder wegnimmt. Von einem einzelnen ausgewählten geht der Absatz
 * selbst nur, wenn sein ganzer Text oder sein Ende dabei ist (word/Editor/DocumentContentBase.js private_Remove).
 */
export const fallsOnParagraphs = (api: LockedTextApi, key: "Backspace" | "Delete"): boolean => {
  const text = documentOf(api);
  const paragraphs = text?.GetCurrentParagraph?.(false, true) ?? [];
  const [first] = paragraphs;
  if (!text || !first) return false;
  if (!text.IsSelectionUse?.()) return reachesOut(first, { key });
  if (text.IsTextSelectionUse?.() === false) return false;
  return (
    paragraphs.length > 1 || first.IsSelectionFromStart?.() === true || first.IsSelectionToEnd?.() === true
  );
};

/**
 * Merkt sich, was Rücktaste oder Entf jetzt träfe; das Ergebnis sagt später, ob es noch dasselbe ist. Hat die andere
 * Person inzwischen den Absatz gelöscht, verbände die Taste andere oder löschte einen Buchstaben, den niemand meinte.
 * Hat sie zwei verbunden, reicht eine Auswahl über beide danach bis ans Ende.
 */
export const watchTarget = (api: LockedTextApi, event: KeyboardEvent): (() => boolean) => {
  const text = documentOf(api);
  if (!text || text.GetCurrentSlide || !["Backspace", "Delete"].includes(event.key)) return () => true;
  if (text.IsSelectionUse?.()) {
    const selected = () => text.GetSelectedText?.(false)?.replace(/\s/g, "");
    const before = selected();
    return () => {
      if (!text.IsSelectionUse?.()) return false;
      if (before !== undefined && selected() === before) return true;
      // Sonst ersetzte, was inzwischen getippt ist und noch wartet, die falsche Auswahl.
      dropSelection(text);
      return false;
    };
  }
  const joined = () => {
    const [paragraph] = text.IsSelectionUse?.() ? [] : (text.GetCurrentParagraph?.(false, true) ?? []);
    return paragraph && reachesOut(paragraph, event) ? checkedFor(paragraph, event) : [];
  };
  const before = joined();
  return () => {
    const now = joined();
    return now.length > 0 && now.length === before.length && now.every((each, at) => each === before[at]);
  };
};

/** Fremde Sperren, die in dieser Kopie nicht mehr aufhalten, was am Cursor in einem Absatz bleibt. */
const freed = new WeakSet<Lock>();

/** Wonach die Engine wegen einer freigegebenen Sperre fragt, je Dokument. */
const freedIds = new WeakMap<LogicDocument, Set<string>>();

/**
 * Ob eine Änderung, die eine Sperre braucht, in einem hier freigegebenen Absatz ausfallen muss. Das Relay sagt nicht
 * immer ab: Hat die andere Person schon gespeichert, ist die Sperre dort frei, während ihre Änderung hier noch
 * nicht übernommen ist. Enter teilte den Absatz dann ein zweites Mal, und der Text dahinter stünde doppelt da.
 */
export const isOnlyFreedHere = (api: LockedTextApi, ids: unknown): boolean => {
  const text = documentOf(api);
  const here = text && freedIds.get(text);
  return Boolean(here && Array.isArray(ids) && ids.some((id) => here.has(id)));
};

/** Die fremden Sperren, wegen denen die Engine die Eingabe jetzt verwürfe. */
const locksAgainst = (api: LockedTextApi, input: Input): Lock[] => {
  const text = documentOf(api);
  if (!text) return [];
  if (!text.GetCurrentSlide) {
    if (input !== "text" && !isEditing(input)) return [];
    const paragraphs = text.GetCurrentParagraph?.(false, true) ?? [];
    const [cursorIn] = text.IsSelectionUse?.() ? [] : paragraphs;
    const checked = cursorIn && input !== "text" ? checkedFor(cursorIn, input) : paragraphs;
    const staysInside = cursorIn !== undefined && (input === "text" || !reachesOut(cursorIn, input));
    return foreign([...around(text), ...checked]).filter((lock) => !(staysInside && freed.has(lock)));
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

/** Ob die Frist hier schon einmal um ist; was dann noch aufgehalten wird, wartet kein zweites Mal. */
export const hasWaitedFor = (api: LockedTextApi, input: Input): boolean =>
  locksAgainst(api, input).every((lock) => freed.has(lock));

/**
 * Die Sperre bleibt fremd, nur ihre Prüfung lässt am Cursor durch, bis die Engine die Sperre selbst ändert: wenn
 * die andere Person sie abgibt (word/api.js onLocksReleased) oder diese sie bekommt. So hält sie wie sonst auch
 * noch auf, bis die fremde Änderung übernommen ist (word/Editor/CollaborativeEditing.js Release_Locks).
 */
const freeLock = (text: LogicDocument, lock: Lock): void => {
  const { Check: check, Set_Type: setType } = lock;
  const all = freedIds.get(text) ?? new Set<string>();
  const own = new Set<string>();
  freedIds.set(text, all);
  freed.add(lock);
  lock.Check = (id) => {
    if (text.IsSelectionUse?.()) {
      check?.call(lock, id);
      return;
    }
    own.add(id);
    all.add(id);
    text.CollaborativeEditing?.Add_CheckLock(id);
  };
  lock.Set_Type = (...change) => {
    freed.delete(lock);
    for (const id of own) all.delete(id);
    Object.assign(lock, { Check: check, Set_Type: setType });
    lock.Set_Type(...change);
  };
};

/** Im Textfeld nur dort: Die Auswahl des Dokuments aufzuheben, verließe es (word/Editor/DrawingsController.js). */
const dropSelection = (text: LogicDocument): void => {
  const isInBox = Boolean(text.DrawingObjects?.selectedObjects.length);
  const holder = isInBox ? text.DrawingObjects?.getTargetDocContent?.() : text;
  holder?.RemoveSelection?.();
};

/**
 * Gibt die Stelle nur in dieser Kopie frei; false, wenn die Taste stattdessen ausfallen muss. Kommt die fremde
 * Änderung doch noch, übernimmt die Engine sie wie sonst. Sind inzwischen Absätze verbunden oder ganz gelöscht, die
 * die andere Person auch ändert, blieben die Kopien aber nicht gleich. Rücktaste und Entf fragen das Relay dafür
 * nicht (word/Editor/Document.js OnKeyDown, `DontLockInFastMode`). In einer Präsentation warten nur
 * Formate, und die lehnte das Relay ohnehin ab.
 */
export const freeText = (api: LockedTextApi, input: Input): boolean => {
  const text = documentOf(api);
  if (!text || text.GetCurrentSlide) return false;
  // Text ersetzt dann keine Auswahl, sondern kommt dazu. Zu einem ausgewählten Textfeld käme er woanders hin.
  if (input === "text" && text.IsSelectionUse?.()) {
    if (text.IsTextSelectionUse?.() === false) return false;
    dropSelection(text);
  }
  for (const lock of locksAgainst(api, input)) if (!freed.has(lock)) freeLock(text, lock);
  return !isTextLocked(api, input);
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
export const watchLockedText = (retry: () => void, free: () => void, hasWaited: () => boolean) => {
  const state = { stuck: false, timer: false, first: undefined as object | undefined, since: 0 };
  return (isStuck: boolean | null, first?: object) => {
    state.stuck = isStuck ?? state.stuck;
    if (first !== state.first) Object.assign(state, { first, since: Date.now() });
    if (!state.stuck || state.timer) return;
    state.timer = true;
    setTimeout(() => {
      state.timer = false;
      if (state.stuck && (hasWaited() || Date.now() - state.since >= WAIT_LIMIT_MS)) free();
      retry();
    }, FREE_AGAIN_MS);
  };
};
