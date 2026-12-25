/**
 * Was jemand tippt, während die Engine beim gemeinsamen Bearbeiten nichts annimmt.
 *
 * Sie verwirft dann Tasten und Text, in vier Fällen:
 * - Sie übernimmt Änderungen der anderen. `Apply_Changes` startet die Aktion „ApplyChanges“
 *   (common/CollaborativeEditingBase.js), die erst endet, wenn Schriften und Bilder dazu geladen sind
 *   (OnEnd_Load_Objects), und bei `isLongAction` verwirft ihr Eingabefeld alles (common/text_input2.js
 *   onKeyDown, onInput). Meist sind das wenige Millisekunden, mit neuen Schriften bis zu Sekunden.
 * - Sie lädt eine Schrift für ein getipptes Zeichen, etwa das erste „ (common/text_input2.js
 *   checkTextInput); auch dann gilt `isLongAction`.
 * - Sie wartet auf eine Sperre vom Relay, etwa nach Enter oder „Fett“ (OnEnd_CheckLock in
 *   word/Editor/CollaborativeEditing.js und slide/Editor/CollaborativeEditing.js). So lange gilt die
 *   globale Sperre, und der Text prüft sie (word/Editor/Document.js CanPerformAction).
 * - Sie speichert erst, bevor sie etwas zurücknimmt, das schon beim Relay ist (Document_Undo).
 * - Der Absatz gehört gerade jemand anderem (locked-text.ts).
 *
 * Hier wartet die Eingabe so lange und geht danach in derselben Reihenfolge an die Engine, auf dem Weg,
 * den der Browser nimmt: erst die Taste, dann der Text, wenn die Engine sie nicht selbst verarbeitet
 * hat. Den Text bestimmt weiter der Browser; er schreibt ihn ins Eingabefeld der Engine, das niemand
 * sieht, und von dort kommt er hierher. So gelten Tastaturbelegung, Eingabemethoden und
 * Bildschirmtastaturen wie sonst.
 */

import type { SearchApi } from "./engine-types";
import { isCopy, isCutOrPaste } from "./held-clipboard";
import { holdCommands, type MovingApi } from "./held-commands";
import { holdPresses } from "./held-presses";
import { freeText, type Input, isTextLocked, type LockedTextApi, watchLockedText } from "./locked-text";
import { followRelayLock, type GlobalLock, type RelayApi, type StepHistory } from "./relay-lock";

/** common/text_input2.js: das Eingabefeld der Engine und was sie von seinem Text schon kennt. */
export type TextInput = {
  Text: string;
  IsComposition: boolean;
  getAreaValue(): string;
  /** Drückt so oft die Rücktaste. */
  removeText(length: number): void;
  onInput(event: Pick<Event, "type" | "preventDefault" | "stopPropagation">): void;
};

/** Was sdkjs dafür hat (common/apiBase.js, word/api.js, slide/api.js). */
export type HeldInputApi = {
  isLongAction(): boolean;
  /** Ob die Verbindung zum Relay fehlt (Aktion „Disconnect“). */
  isActionWithRestriction(): boolean;
  isViewMode: boolean;
  /** Schreibt Text am Cursor, als Codepoints. */
  asc_enterText(codes: number[]): void;
} & Pick<SearchApi, "asc_findText" | "asc_replaceText" | "asc_endFindText">;

/** common/libfont/character.js: sucht zu Zeichen die Schrift und lädt sie. */
export type HeldInputFonts = {
  AscFonts: {
    FontPickerByCharacter: {
      checkTextLight(codes: number[], isCodes: true): boolean;
      loadFonts(context: null, callback: () => void): void;
    };
  };
};

type Api = HeldInputApi &
  MovingApi &
  LockedTextApi &
  RelayApi & {
    getFocusElement(): HTMLElement;
    Copy(): boolean | undefined;
    asc_registerCallback(name: "asc_onStartAction" | "asc_onEndAction", callback: () => void): void;
  };

type InputWindow = Pick<Window, "addEventListener" | "document" | "navigator" | "reportError"> &
  HeldInputFonts & {
    AscCommon: {
      g_inputContext?: TextInput | null;
      CollaborativeEditing?: GlobalLock;
      History?: StepHistory;
    };
  };

/** Text, den der Browser ins Eingabefeld geschrieben hat, und wie viele Zeichen er dafür löschte. */
type Written = { removed: number; text: string };

type Held =
  /** `isDue`: Nach einer Absage kommt die Taste nur wieder, wenn die Engine sie zurückgenommen hat. */
  | { type: "key"; event: KeyboardEvent; isDue?: () => boolean }
  | ({ type: "text"; key?: KeyboardEvent; fontsAsked?: boolean } & Written)
  /** Ein Wort, das schon vor der Sperre angefangen war und in ihr fertig wurde; `value` steht dann im Feld. */
  | { type: "composed"; value: string; fontsAsked?: boolean }
  | { type: "copy" }
  /** Ein Befehl oder Klick, der die Auswahl versetzt. */
  | { type: "command"; run: () => void };

type Queue = {
  /** Ob eine Eingabe jetzt warten muss. */
  isHolding: (input?: Input) => boolean;
  /** Diese Taste bekommt jetzt die Engine. */
  pressing: (event: KeyboardEvent) => void;
  /** Ob etwas wartet, das noch an die Engine geht. */
  hasWaiting: () => boolean;
  /** Was im Eingabefeld steht, sobald die Engine das wartende Wort bekommt; null, wenn keins wartet. */
  composed: () => string | null;
  push: (held: Held) => void;
  /** Der Browser hat zur letzten Taste Text geschrieben, oder ohne Taste. */
  write: (change: Written) => void;
  setComposing: (isComposing: boolean) => void;
};

/** Für `onInput` der Engine, die von einem Ereignis nur den Namen und diese beiden Methoden braucht. */
const inputEvent = (type: string) => ({ type, preventDefault: () => {}, stopPropagation: () => {} });

/** Umschalttasten allein: Sie bewirken nichts, und jede Taste danach nennt sie selbst. */
const isModifier = ({ key }: KeyboardEvent) => ["Control", "Shift", "Alt", "AltGraph", "Meta"].includes(key);

/** Ob der Browser zu der Taste Text schreiben kann; Strg+Alt ist unter Windows AltGr. */
const mayWrite = ({ key, ctrlKey, metaKey, altKey }: KeyboardEvent) =>
  [...key].length === 1 && !metaKey && (!ctrlKey || altKey);

/** Tasten einer Eingabemethode oder Bildschirmtastatur; was sie bedeuten, sagt erst die Komposition. */
const isComposingKey = (event: KeyboardEvent) =>
  event.isComposing || event.key === "Process" || event.key === "Unidentified" || event.key === "Dead";

/** Was sich von `before` zu `after` geändert hat; alles ab der ersten anderen Stelle gilt als neu. */
const changeOf = (before: string, after: string): Written => {
  const [old, now] = [[...before], [...after]];
  const different = old.findIndex((char, index) => char !== now[index]);
  const kept = different === -1 ? old.length : different;
  return { removed: old.length - kept, text: now.slice(kept).join("") };
};

/** Dieselbe Taste noch einmal: Ein Ereignis, das schon lief, lässt sich nicht erneut auslösen. */
const again = (type: "keydown" | "keyup", event: KeyboardEvent) =>
  new KeyboardEvent(type, {
    key: event.key,
    code: event.code,
    keyCode: event.keyCode,
    which: event.which,
    location: event.location,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    modifierAltGraph: event.getModifierState("AltGraph"),
    bubbles: true,
    cancelable: true,
  });

/**
 * Nimmt aus dem Eingabefeld, was der Browser gerade hineingeschrieben hat; danach steht dort wieder,
 * was die Engine kennt. Auf dem iPhone ist es ein bearbeitbares Element und kein Textfeld
 * (common/text_input2.js InputTextElementType); dort schreibt der Browser Leerzeichen als geschützte.
 */
const takeText = (input: TextInput, field: HTMLElement, known: string): Written => {
  const change = changeOf(known, input.getAreaValue());
  if (!change.removed && !change.text) return change;
  if (field instanceof HTMLTextAreaElement || "value" in field) {
    (field as HTMLTextAreaElement).value = known;
    return change;
  }
  field.textContent = known;
  return { ...change, text: change.text.replaceAll("\u00a0", " ") };
};

/**
 * Lässt die Engine ihr Eingabefeld nicht fokussieren, wenn der Fokus inzwischen woanders ist: Sie tut
 * es nach Enter und vielen anderen Tasten (common/text_input2.js clear).
 */
const keepingFocus = (win: InputWindow, field: HTMLElement, run: () => void): void => {
  const isElsewhere = !win.document.hasFocus() || win.document.activeElement !== field;
  if (isElsewhere) field.focus = () => {};
  try {
    run();
  } finally {
    Reflect.deleteProperty(field, "focus");
  }
};

/** Lädt einmal die Schriften, die den Zeichen fehlen; true, solange die Eingabe darauf warten muss. */
const asksForFonts = (win: InputWindow, held: { fontsAsked?: boolean }, codes: number[]): boolean => {
  const fonts = win.AscFonts.FontPickerByCharacter;
  if (held.fontsAsked || codes.length === 0 || !fonts.checkTextLight(codes, true)) return false;
  held.fontsAsked = true;
  // Das ist selbst eine Aktion, deren Ende die Engine meldet.
  fonts.loadFonts(null, () => {});
  return true;
};

const codesOf = (text: string) => [...text].map((char) => char.codePointAt(0) as number);

/** Gibt eine Eingabe an die Engine, wie es der Browser täte; false, wenn sie dafür erst etwas lädt. */
const replay = (win: InputWindow, api: Api, input: TextInput, held: Held): boolean => {
  const field = api.getFocusElement();
  const press = (event: KeyboardEvent) => {
    const isOpen = field.dispatchEvent(again("keydown", event));
    field.dispatchEvent(again("keyup", event));
    return isOpen;
  };
  switch (held.type) {
    case "key":
      if (held.isDue?.() !== false) press(held.event);
      return true;
    case "text": {
      const codes = codesOf(held.text);
      if (asksForFonts(win, held, codes)) return false;
      if (held.key && !press(held.key)) return true;
      if (held.removed) input.removeText(held.removed);
      if (codes.length > 0) api.asc_enterText(codes);
      return true;
    }
    case "composed":
      // Ohne die Schrift beendete die Engine das Wort, bevor sie es schreibt, und ließe den Anfang stehen.
      if (asksForFonts(win, held, codesOf(held.value))) return false;
      input.onInput(inputEvent("compositionend"));
      return true;
    case "copy":
      api.Copy();
      return true;
    case "command":
      held.run();
      return true;
  }
};

/** Was davon auf einen freien Absatz wartet; Klicks und Befehle versetzen nur den Cursor. */
const inputOf = (held?: Held): Input | null => {
  if (held?.type === "key") return held.event;
  return held?.type === "text" || held?.type === "composed" ? "text" : null;
};

/** So oft kommt eine abgelehnte Taste wieder; sonst liefe sie im Kreis, etwa wenn die andere Person hängt. */
const MAX_REFUSALS = 10;

const createQueue = (win: InputWindow, api: Api): Queue => {
  const queue: Held[] = [];
  const state = {
    composing: false,
    replaying: false,
    pressed: null as KeyboardEvent | null,
    refusals: 0,
  };
  /**
   * Nur ansehen lässt auch die ausgefallene Engine, und ohne Verbindung sagt die Statuszeile, dass
   * nichts ankommt: Dann wartet nichts, sonst erschiene viel später, was längst vergessen ist.
   */
  const isClosed = () => api.isViewMode || api.isActionWithRestriction();
  /** Worauf der Anfang der Schlange wartet, wenn die Stelle jemand anderem gehört. */
  const stuckInput = (): Input | null => {
    const input = inputOf(queue[0]);
    return input && isTextLocked(api, input) ? input : null;
  };
  const flush = () => {
    if (isClosed()) queue.length = 0;
    const input = win.AscCommon.g_inputContext;
    if (!input || state.composing || state.replaying) return;
    state.replaying = true;
    try {
      keepingFocus(win, api.getFocusElement(), () => {
        // Enter, Einfügen oder neue Zeichen sperren selbst wieder; der Rest wartet auf dessen Ende.
        while (queue.length > 0 && !isBlocked() && !stuckInput()) {
          // Vorher heraus: Wirft die Engine, käme dieselbe Eingabe sonst immer wieder.
          const held = queue.shift() as Held;
          if (!("isDue" in held)) state.refusals = 0;
          if (!replay(win, api, input, held)) queue.unshift(held);
        }
      });
    } catch (error) {
      // Im Fenster der Engine, nicht der App: Nur so erfährt sie von ihrem Ausfall und stellt auf
      // „nur ansehen“ (common/apiBase.js window.onerror). Was dann noch wartet, verwirft `flush`.
      win.reportError(error);
      queueMicrotask(flush);
    } finally {
      state.replaying = false;
    }
    look();
  };
  const watch = watchLockedText(flush, () => {
    const input = stuckInput();
    if (input) freeText(api, input);
  });
  const look = () => watch(isBlocked() ? null : stuckInput() !== null, queue[0]);
  const isWaiting = followRelayLock(api, win.AscCommon.CollaborativeEditing, flush, {
    asking: () => state.pressed,
    history: () => win.AscCommon.History,
    onRefuse: (event, isUndone) => {
      state.refusals += 1;
      // Buchstaben fragen nicht; zu ihnen gehörte noch der Text.
      if (!mayWrite(event) && state.refusals <= MAX_REFUSALS)
        queue.unshift({ type: "key", event, isDue: isUndone });
    },
  });
  const isBlocked = () => api.isLongAction() || isWaiting();
  // Beides meldet die Engine, bevor es gilt (common/apiBase.js sync_StartAction, sync_EndAction).
  api.asc_registerCallback("asc_onStartAction", () =>
    queueMicrotask(() => {
      if (isClosed()) queue.length = 0;
    }),
  );
  api.asc_registerCallback("asc_onEndAction", () => queueMicrotask(flush));

  return {
    isHolding: (input) =>
      !state.replaying &&
      !isClosed() &&
      (queue.length > 0 || isBlocked() || (input !== undefined && isTextLocked(api, input))),
    pressing: (event) => {
      state.pressed = event;
      // Fragt sie das Relay, dann sofort; danach fragt etwas anderes, etwa ein Knopf.
      setTimeout(() => {
        if (state.pressed === event) state.pressed = null;
      });
    },
    hasWaiting: () => queue.length > 0 && !isClosed(),
    composed: () => queue.find((held) => held.type === "composed")?.value ?? null,
    push: (held) => {
      queue.push(held);
      look();
    },
    write: (change) => {
      const last = queue.at(-1);
      if (last?.type === "key" && mayWrite(last.event))
        queue.splice(-1, 1, { type: "text", key: last.event, ...change });
      else if (change.removed || change.text) queue.push({ type: "text", ...change });
    },
    setComposing: (isComposing) => {
      state.composing = isComposing;
      // Erst nach dem Ereignis: Ein wartendes Enter leerte sonst das Feld, bevor das Wort gelesen ist.
      if (!isComposing) setTimeout(flush);
    },
  };
};

/** Hält Eingaben ins Dokument zurück, solange die Engine keine annimmt. */
export const holdInput = (win: InputWindow, api: Api): void => {
  const queue = createQueue(win, api);
  const state = { composing: false };
  const runLater = (run: () => void) => queue.push({ type: "command", run });
  holdCommands(api, queue.hasWaiting, runLater);
  /** Was die Engine vom Text im Eingabefeld kennt oder mit „composed“ noch bekommt. */
  const known = (input: TextInput) => queue.composed() ?? input.Text;

  /** Hört vor der Engine zu und behält das Ereignis, wenn sie es jetzt verwerfen würde. */
  const intercept = <N extends keyof WindowEventMap>(
    name: N,
    hold: (event: WindowEventMap[N], input: TextInput) => void,
    passes: (event: WindowEventMap[N]) => boolean = () => false,
  ) =>
    win.addEventListener(
      name,
      (event) => {
        const input = win.AscCommon.g_inputContext;
        if (!input || event.defaultPrevented || event.target !== api.getFocusElement()) return;
        // Ausschneiden und Einfügen lehnt die Engine in einem fremden Absatz selbst ab.
        const isClipboard = name === "cut" || name === "paste";
        const key = "key" in event ? (event as KeyboardEvent) : null;
        if (!queue.isHolding(key ?? (isClipboard ? undefined : "text")) || passes(event)) {
          if (key && name === "keydown") queue.pressing(key);
          return;
        }
        event.stopImmediatePropagation();
        hold(event, input);
      },
      true,
    );
  // Auch ohne Sperre: Eine Komposition kann vor ihr beginnen und nach ihr enden.
  const setComposing = (isComposing: boolean) => {
    state.composing = isComposing;
    queue.setComposing(isComposing);
  };
  win.addEventListener("compositionstart", () => setComposing(true), true);
  win.addEventListener("compositionend", () => setComposing(false), true);
  // Auf Android leert die Engine ihr Feld, wenn der Finger mitten im Wort tippt oder wischt
  // (common/Scrolls/mobileTouchManagerBase.js checkPointerMultiTouchRemove); dann meldet der Browser kein Ende.
  const endLostWord = (isComposing: boolean) => state.composing && !isComposing && setComposing(false);
  win.addEventListener("keydown", (event) => endLostWord(isComposingKey(event)), true);
  win.addEventListener("input", (event) => endLostWord((event as InputEvent).isComposing), true);
  intercept(
    "keydown",
    (event) => {
      if (isComposingKey(event)) return;
      if (!mayWrite(event) || isCutOrPaste(event)) event.preventDefault();
      if (!isCutOrPaste(event)) queue.push(isCopy(event) ? { type: "copy" } : { type: "key", event });
    },
    // Kopieren ändert nichts, und auf das Relay wartend kopiert die Engine schon.
    (event) => isModifier(event) || (isCopy(event) && !queue.hasWaiting() && !api.isLongAction()),
  );
  // Ohne die Engine schreibt der Browser den Text; sie selbst verhinderte es in `keypress`.
  intercept("keypress", () => {});
  intercept("compositionstart", () => {});
  intercept("compositionupdate", () => {});
  intercept("compositionend", (_event, input) => {
    if (input.IsComposition && queue.composed() === null)
      queue.push({ type: "composed", value: input.getAreaValue() });
    else queue.write(takeText(input, api.getFocusElement(), known(input)));
  });
  intercept("input", (_event, input) => {
    if (!state.composing) queue.write(takeText(input, api.getFocusElement(), known(input)));
  });
  // Beides gilt nur im Augenblick der Taste: Später lehnte der Browser das Ausschneiden ab, und ein
  // Einfügen danach brächte den alten Inhalt der Zwischenablage ins Dokument. Es fällt aus wie bei der
  // Engine (common/clipboard_base.js _private_onpaste), und das sieht die Person sofort.
  intercept("cut", (event) => event.preventDefault());
  intercept("paste", (event) => event.preventDefault());
  holdPresses(win, queue.hasWaiting, runLater);
};
