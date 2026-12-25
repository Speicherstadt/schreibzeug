/**
 * Was jemand tippt, während die Engine nichts annimmt, in Text, Präsentation und Tabelle.
 *
 * Sie verwirft dann Tasten und Text, in vier Fällen:
 * - Sie übernimmt Änderungen der anderen. `Apply_Changes` startet die Aktion „ApplyChanges“
 *   (common/CollaborativeEditingBase.js), die erst endet, wenn Schriften und Bilder dazu geladen sind
 *   (OnEnd_Load_Objects), und bei `isLongAction` verwirft ihr Eingabefeld alles (common/text_input2.js
 *   onKeyDown, onInput). Meist sind das wenige Millisekunden, mit neuen Schriften bis zu Sekunden.
 * - Sie lädt eine Schrift für ein getipptes Zeichen, etwa das erste „ (common/text_input2.js checkTextInput,
 *   common/libfont/character.js loadFonts); auch dann gilt `isLongAction`, und auch, wenn niemand sonst da ist.
 * - Sie wartet auf eine Sperre vom Relay, etwa nach Enter oder „Fett“ (OnEnd_CheckLock in
 *   word/Editor/CollaborativeEditing.js und slide/Editor/CollaborativeEditing.js). So lange gilt die
 *   globale Sperre, und der Text prüft sie (word/Editor/Document.js CanPerformAction).
 * - Sie speichert erst, bevor sie etwas zurücknimmt, das schon beim Relay ist (Document_Undo).
 * Die letzten beiden gibt es in der Tabelle nicht: Sie nimmt Text auch an, während sie auf eine Sperre wartet, und
 * ihr `Get_GlobalLock` ist immer false (cell/model/DrawingObjects/GlobalCounters.js).
 *
 * Hier wartet die Eingabe so lange und geht danach in derselben Reihenfolge an die Engine, auf dem Weg,
 * den der Browser nimmt: erst die Taste, dann der Text, wenn die Engine sie nicht selbst verarbeitet
 * hat. Den Text bestimmt weiter der Browser; er schreibt ihn ins Eingabefeld der Engine, das niemand
 * sieht, und von dort kommt er hierher. So gelten Tastaturbelegung, Eingabemethoden und
 * Bildschirmtastaturen wie sonst.
 */

import { isCopy, isCutOrPaste } from "./held-clipboard";
import { type HeldSearchApi, holdCommands, type MovingApi } from "./held-commands";
import { holdFormulaBar } from "./held-formula-bar";
import { again, isComposingKey, isModifier, mayWrite } from "./held-keys";
import { holdPresses } from "./held-presses";
import { rememberView, type ScrolledApi } from "./held-view";
import { followRelayLock, type GlobalLock, type RelayApi } from "./relay-lock";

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
  /** Ob sie Eingaben annimmt; `isFromInput` lässt den Fokus, wo er ist. Nur die Tabelle hat eigene Felder im Rahmen. */
  asc_enableKeyEvents?(isEnabled: boolean, isFromInput: true): void;
};

/** common/libfont/character.js: sucht zu Zeichen die Schrift und lädt sie. */
export type HeldInputFonts = {
  AscFonts: {
    FontPickerByCharacter: {
      checkTextLight(codes: number[], isCodes: true): boolean;
      loadFonts(context: null, callback: () => void): void;
      /** Was die Engine nach dem Laden selbst nachholt, etwa den Text der Formelleiste. */
      CallbackObj: { _callback: unknown };
    };
  };
};

type Api = HeldInputApi &
  HeldSearchApi &
  MovingApi &
  ScrolledApi &
  RelayApi & {
    getFocusElement(): HTMLElement;
    /** Text und Präsentation; in der Tabelle heißt es `asc_Copy`. */
    Copy?(): boolean | undefined;
    asc_Copy?(): boolean | undefined;
    /** Nur in der Tabelle: ob gerade eine Zelle bearbeitet wird, auch in der Leiste. */
    asc_getCellEditMode?(): boolean;
    asc_registerCallback(name: "asc_onStartAction" | "asc_onEndAction", callback: () => void): void;
  };

type InputWindow = Pick<Window, "addEventListener" | "document" | "navigator" | "reportError"> &
  HeldInputFonts & {
    AscCommon: {
      g_inputContext?: TextInput | null;
      CollaborativeEditing?: GlobalLock;
    };
  };

/** Text, den der Browser ins Eingabefeld geschrieben hat, und wie viele Zeichen er dafür löschte. */
type Written = { removed: number; text: string };

export type Held =
  | { type: "key"; event: KeyboardEvent }
  | ({ type: "text"; key?: KeyboardEvent; fontsAsked?: boolean } & Written)
  /** Text, der selbst auf seine Schrift wartet: was vor ihm im Eingabefeld stand und was danach. */
  | { type: "written"; known: string; value: string }
  /** Ein Wort, das schon vor der Sperre angefangen war und in ihr fertig wurde; `value` steht dann im Feld. */
  | { type: "composed"; value: string; fontsAsked?: boolean }
  | { type: "copy" }
  /** Ein Befehl oder Klick, der die Auswahl versetzt. */
  | { type: "command"; run: () => void };

export type Queue = {
  /** Ob eine Eingabe jetzt warten muss. */
  isHolding: () => boolean;
  /** Ob die Engine gerade alles annimmt. */
  isOpen: () => boolean;
  /** Ob etwas wartet, das noch an die Engine geht; nicht mehr, während es das tut. */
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

/** Was sich von `before` zu `after` geändert hat; alles ab der ersten anderen Stelle gilt als neu. */
const changeOf = (before: string, after: string): Written => {
  const [old, now] = [[...before], [...after]];
  const different = old.findIndex((char, index) => char !== now[index]);
  const kept = different === -1 ? old.length : different;
  return { removed: old.length - kept, text: now.slice(kept).join("") };
};

/** Ein Feld wie der Zellbezug der Tabelle; das Blatt selbst ist keins. */
const isField = (target: EventTarget | null) => (target as Element | null)?.nodeName === "INPUT";

const fill = (field: HTMLElement, value: string): void => {
  if ("value" in field) field.value = value;
  else field.textContent = value;
};

/**
 * Nimmt aus dem Eingabefeld, was der Browser gerade hineingeschrieben hat; danach steht dort wieder,
 * was die Engine kennt. Auf dem iPhone ist es ein bearbeitbares Element und kein Textfeld
 * (common/text_input2.js InputTextElementType); dort schreibt der Browser Leerzeichen als geschützte.
 */
const takeText = (input: TextInput, field: HTMLElement, known: string): Written => {
  const change = changeOf(known, input.getAreaValue());
  if (!change.removed && !change.text) return change;
  fill(field, known);
  return "value" in field ? change : { ...change, text: change.text.replaceAll("\u00a0", " ") };
};

/**
 * Lässt die Engine ihr Eingabefeld nicht fokussieren, wenn der Fokus inzwischen woanders ist: Sie tut
 * es nach Enter und vielen anderen Tasten (common/text_input2.js clear).
 */
const keepingFocus = (
  win: InputWindow,
  api: Api,
  bar: HTMLElement | null | undefined,
  run: () => void,
): void => {
  const field = api.getFocusElement();
  const { activeElement } = win.document;
  // Aus der Formelleiste holt sie ihn nach Enter zu Recht zurück.
  const isElsewhere = !win.document.hasFocus() || (activeElement !== field && activeElement !== bar);
  if (isElsewhere) field.focus = () => {};
  // Steht er im Zellbezug oder in der Leiste, nähme die Tabelle keinen Text an und verwürfe ihn
  // (common/text_input2.js, „focus“).
  const isInField = activeElement !== field && (isField(activeElement) || activeElement === bar);
  if (isInField) api.asc_enableKeyEvents?.(true, true);
  try {
    run();
  } finally {
    Reflect.deleteProperty(field, "focus");
    if (isInField && win.document.activeElement === activeElement) api.asc_enableKeyEvents?.(false, true);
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
      press(held.event);
      return true;
    case "text": {
      const codes = codesOf(held.text);
      if (asksForFonts(win, held, codes)) return false;
      if (held.key && !press(held.key)) return true;
      if (held.removed) input.removeText(held.removed);
      if (codes.length > 0) api.asc_enterText(codes);
      return true;
    }
    case "written": {
      // Zurück ins Eingabefeld: Die Engine muss den Text dort kennen, um ihn später zu ändern oder zu löschen,
      // wie es Bildschirmtastaturen ohne eigene Taste tun.
      const { known, value } = held;
      fill(field, input.Text === known ? value : input.Text + changeOf(known, value).text);
      input.onInput(inputEvent("input"));
      return true;
    }
    case "composed":
      // Ohne die Schrift beendete die Engine das Wort, bevor sie es schreibt, und ließe den Anfang stehen.
      if (asksForFonts(win, held, codesOf(held.value))) return false;
      input.onInput(inputEvent("compositionend"));
      return true;
    case "copy":
      if (api.Copy) api.Copy();
      else api.asc_Copy?.();
      return true;
    case "command":
      held.run();
      return true;
  }
};

const createQueue = (win: InputWindow, api: Api, bar?: HTMLElement | null): Queue => {
  const queue: Held[] = [];
  const state = { composing: false, replaying: false };
  /**
   * Nur ansehen lässt auch die ausgefallene Engine, und ohne Verbindung sagt die Statuszeile, dass
   * nichts ankommt: Dann wartet nichts, sonst erschiene viel später, was längst vergessen ist.
   */
  const isClosed = () => api.isViewMode || api.isActionWithRestriction();
  /**
   * Nur eine offene Zelle nimmt auch ohne Verbindung Text an, aber kein Enter (cell/view/CellEditorView.js close): Was
   * vor der ersten Taste oder dem ersten Klick nur auf seine Schrift wartet, gehört noch hinein.
   */
  const dropWhileClosed = () => {
    if (!isClosed()) return;
    const isCellOpen = !api.isViewMode && api.asc_getCellEditMode?.() === true;
    const end = isCellOpen ? queue.findIndex(({ type }) => type !== "written" && type !== "text") : 0;
    if (end !== -1) queue.length = end;
  };
  const flush = () => {
    dropWhileClosed();
    const input = win.AscCommon.g_inputContext;
    if (!input || state.composing || state.replaying) return;
    state.replaying = true;
    try {
      keepingFocus(win, api, bar, () => {
        // Enter, Einfügen oder neue Zeichen sperren selbst wieder; der Rest wartet auf dessen Ende.
        while (queue.length > 0 && !isBlocked()) {
          // Vorher heraus: Wirft die Engine, käme dieselbe Eingabe sonst immer wieder.
          const held = queue.shift() as Held;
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
  };
  const isWaiting = followRelayLock(api, win.AscCommon.CollaborativeEditing, flush);
  const isBlocked = () => api.isLongAction() || isWaiting();
  // Beides meldet die Engine, bevor es gilt (common/apiBase.js sync_StartAction, sync_EndAction).
  api.asc_registerCallback("asc_onStartAction", () => queueMicrotask(dropWhileClosed));
  api.asc_registerCallback("asc_onEndAction", () => {
    // Solange die Trennung noch gilt: Wurde die Zelle in der Zeit geschlossen, stünde der Text sonst in einer anderen.
    dropWhileClosed();
    queueMicrotask(flush);
  });

  return {
    isOpen: () => !state.replaying && !isClosed() && queue.length === 0 && !isBlocked(),
    isHolding: () => !state.replaying && !isClosed() && (queue.length > 0 || isBlocked()),
    hasWaiting: () => !state.replaying && queue.length > 0 && !isClosed(),
    composed: () => queue.find((held) => held.type === "composed")?.value ?? null,
    push: (held) => queue.push(held),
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

/** Hält Eingaben ins Dokument zurück, solange die Engine keine annimmt; `bar` ist ihre Formelleiste, wenn sie eine hat. */
export const holdInput = (win: InputWindow, api: Api, bar?: HTMLElement | null): void => {
  const queue = createQueue(win, api, bar);
  const state = { composing: false };
  const runLater = (run: () => void) => queue.push({ type: "command", run });
  /** Text, den die Engine selbst zurückhält, bis eine Schrift da ist: ein Wort einer Eingabemethode, die Formelleiste. */
  const isLoadingText = () =>
    queue.isHolding() && Boolean(win.AscFonts.FontPickerByCharacter.CallbackObj._callback);
  const hasWaiting = () => queue.hasWaiting() || isLoadingText();
  holdCommands(api, hasWaiting, runLater, queue.hasWaiting);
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
        if (!queue.isHolding() || passes(event)) return;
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
  // Fehlt dem Text eine Schrift, ließe ihn die Engine so lange im Eingabefeld stehen, und wer in der Zeit woanders
  // hinklickt, verliert ihn. Deshalb wartet er hier wie alles, was danach kommt.
  win.addEventListener(
    "input",
    (event) => {
      const input = win.AscCommon.g_inputContext;
      if (!input || event.target !== api.getFocusElement() || state.composing || !queue.isOpen()) return;
      const { Text: known } = input;
      const value = input.getAreaValue();
      // Einen Umbruch am Ende verwirft die Engine (common/text_input2.js onInput); auch er bräuchte eine Schrift.
      if (value.endsWith("\n") || !asksForFonts(win, {}, codesOf(changeOf(known, value).text))) return;
      event.stopImmediatePropagation();
      fill(api.getFocusElement(), known);
      queue.push({ type: "written", known, value });
    },
    true,
  );
  intercept("input", (_event, input) => {
    if (!state.composing) queue.write(takeText(input, api.getFocusElement(), known(input)));
  });
  // Beides gilt nur im Augenblick der Taste: Später lehnte der Browser das Ausschneiden ab, und ein
  // Einfügen danach brächte den alten Inhalt der Zwischenablage ins Dokument. Es fällt aus wie bei der
  // Engine (common/clipboard_base.js _private_onpaste), und das sieht die Person sofort.
  intercept("cut", (event) => event.preventDefault());
  intercept("paste", (event) => event.preventDefault());
  // In die Leiste erst, wenn nichts mehr für die Zelle wartet: Sonst käme es an den Cursor, den der Klick dort setzt.
  const isOwnField = (target: EventTarget | null) =>
    target === bar ? !queue.hasWaiting() : target !== api.getFocusElement() && isField(target);
  holdPresses(win, hasWaiting, runLater, isOwnField, () => {
    // Was danach getippt wird, gehört zur geklickten Zelle, nicht in den Zellbezug.
    if (isField(win.document.activeElement)) api.getFocusElement().focus();
    return rememberView(api);
  });
  if (bar) holdFormulaBar(win, queue, bar, isLoadingText, api);
};
