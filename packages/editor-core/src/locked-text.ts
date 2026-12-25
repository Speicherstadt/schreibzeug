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
type Lock = { Is_Locked(): boolean };
type Lockable = { Lock?: Lock };

/** word/Editor/Document.js oder slide/Editor/Format/Presentation.js */
type LogicDocument = {
  GetCurrentParagraph?(ignoreSelection: false, asArray: true): Lockable[];
  GetCurrentSlide?(): { deleteLock?: Lockable } | null;
  GetCurrentController?(): {
    selectedObjects: Lockable[];
    getTargetDocContent(checkExtents: false, orTable: true): unknown;
  } | null;
};

export type LockedTextApi = { WordControl?: { m_oLogicDocument?: unknown } };

/** Text ohne Taste, etwa von einer Bildschirmtastatur, oder die Taste. */
export type Input = "text" | KeyboardEvent;

const isLocked = (item: Lockable | undefined) => item?.Lock?.Is_Locked() === true;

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

/** Ob die Engine die Eingabe jetzt verwürfe, weil die Stelle jemand anderem gehört. */
export const isTextLocked = (api: LockedTextApi, input: Input): boolean => {
  const text = api.WordControl?.m_oLogicDocument as LogicDocument | null | undefined;
  if (!text) return false;
  if (!text.GetCurrentSlide) {
    if (input !== "text" && !isEditing(input)) return false;
    return text.GetCurrentParagraph?.(false, true).some(isLocked) ?? false;
  }
  if (input === "text" || !isFormat(input)) return false;
  const controller = text.GetCurrentController?.();
  // Ein ausgewähltes Objekt ohne Cursor darin ist kein Text.
  if (!controller?.getTargetDocContent(false, true)) return false;
  return controller.selectedObjects.some(isLocked) || isLocked(text.GetCurrentSlide()?.deleteLock);
};

/** Was die Oberfläche davon zeigt. */
export type HeldInputNews =
  /** Ob Getipptes wartet, weil jemand anderes den Absatz bearbeitet. */
  | { type: "textWaiting"; value: boolean }
  /** Getippter Text, der nicht mehr ins Dokument kommt. */
  | { type: "textLeftOut"; text: string };

export type Tell = (news: HeldInputNews) => void;

/** Wie oft nachgesehen wird, ob der Absatz wieder frei ist; die Engine meldet es nicht. */
const FREE_AGAIN_MS = 40;

/** So lange behält eine hängende Engine ihre Sperren höchstens (apps/server collab/save-lock.ts). */
const WAIT_LIMIT_MS = 60_000;

/**
 * Sieht nach, solange der Anfang der Schlange (`first`) auf einen fremden Absatz wartet, sagt es weiter und
 * gibt irgendwann auf: Klicks und Pfeiltasten warten mit, und so lange ließe sich nichts anderes tun.
 * `isStuck` ist `null`, solange die Engine etwas übernimmt; dann bleibt es bei dem, was vorher galt.
 */
export const watchLockedText = (tell: Tell, retry: () => void, giveUp: () => void) => {
  const state = { stuck: false, timer: false, first: undefined as object | undefined, since: 0 };
  return (isStuck: boolean | null, first?: object) => {
    if (isStuck !== null && isStuck !== state.stuck) {
      state.stuck = isStuck;
      tell({ type: "textWaiting", value: isStuck });
    }
    if (first !== state.first) Object.assign(state, { first, since: Date.now() });
    if (!state.stuck) return;
    if (Date.now() - state.since >= WAIT_LIMIT_MS) return giveUp();
    if (state.timer) return;
    state.timer = true;
    setTimeout(() => {
      state.timer = false;
      retry();
    }, FREE_AGAIN_MS);
  };
};
