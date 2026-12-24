import type { CommonEventArgs, EngineApiBase, GlobalLock, TextInput } from "./engine-types";

/**
 * Was jemand tippt, während die Engine beim gemeinsamen Bearbeiten nichts annimmt.
 *
 * Sie verwirft dann Tasten und Text, in zwei Fällen:
 * - Sie übernimmt Änderungen der anderen. `Apply_Changes` startet die Aktion „ApplyChanges“
 *   (common/CollaborativeEditingBase.js), die erst endet, wenn Schriften und Bilder dazu geladen sind
 *   (OnEnd_Load_Objects), und bei `isLongAction` verwirft ihr Eingabefeld alles (common/text_input2.js
 *   onKeyDown, onInput). Meist sind das wenige Millisekunden, mit neuen Schriften bis zu Sekunden.
 * - Sie wartet auf eine Sperre vom Relay, etwa nach Enter oder „Fett“ (OnEnd_CheckLock in
 *   word/Editor/CollaborativeEditing.js und slide/Editor/CollaborativeEditing.js). So lange gilt die
 *   globale Sperre, und der Text prüft sie (word/Editor/Document.js CanPerformAction).
 *
 * Hier wartet die Eingabe so lange und geht danach in derselben Reihenfolge an dasselbe Feld, auf dem
 * Weg, den der Browser nimmt: erst die Taste, dann der Text, wenn die Engine sie nicht selbst
 * verarbeitet hat. Den Text bestimmt weiter der Browser; er schreibt ihn ins Eingabefeld, das der
 * Benutzer nicht sieht, und von dort kommt er hierher. So gelten Tastaturbelegung, Eingabemethoden
 * und Bildschirmtastaturen wie sonst.
 */

/** Text, den der Browser ins Eingabefeld geschrieben hat, und wie viele Zeichen er dafür löschte. */
type Written = { removed: number; text: string };

type Held =
  | { type: "key"; event: KeyboardEvent; text: string }
  | ({ type: "text" } & Written)
  /** Ein Wort, das schon vor der Sperre angefangen war und in ihr fertig wurde. */
  | { type: "composed" }
  | { type: "paste"; data: DataTransfer };

type BlockingApi = Pick<
  EngineApiBase<CommonEventArgs>,
  "isLongAction" | "isActionWithRestriction" | "isViewMode" | "getFocusElement" | "asc_registerCallback"
>;

type InputWindow = Pick<Window, "addEventListener"> & {
  AscCommon: { g_inputContext?: TextInput | null; CollaborativeEditing?: GlobalLock };
};

/** Für `onInput` der Engine, die von einem Ereignis nur den Namen und diese beiden Methoden braucht. */
const inputEvent = (type: string) => ({ type, preventDefault: () => {}, stopPropagation: () => {} });

/** Strg+V, Cmd+V oder Umschalt+Einfg: Der Browser macht daraus ein `paste`, und das zählt. */
const isPaste = ({ key, ctrlKey, metaKey, shiftKey }: KeyboardEvent) =>
  ((ctrlKey || metaKey) && key.toLowerCase() === "v") || (shiftKey && key === "Insert");

/** Ob der Browser zu der Taste Text schreiben kann; Strg+Alt ist unter Windows AltGr. */
const mayWrite = ({ key, ctrlKey, metaKey, altKey }: KeyboardEvent) =>
  [...key].length === 1 && !metaKey && (!ctrlKey || altKey);

/** Tasten einer Eingabemethode oder Bildschirmtastatur; was sie bedeuten, sagt erst die Komposition. */
const isComposing = (event: KeyboardEvent) =>
  event.isComposing || event.key === "Process" || event.key === "Unidentified" || event.key === "Dead";

/** Die Daten eines `paste` gelten nur, solange es läuft. */
const copyOf = (source: DataTransfer): DataTransfer => {
  const copy = new DataTransfer();
  for (const type of source.types) if (type !== "Files") copy.setData(type, source.getData(type));
  for (const file of source.files) copy.items.add(file);
  return copy;
};

/** Was sich von `before` zu `after` am Ende geändert hat. */
const changeOf = (before: string, after: string): Written => {
  const [old, now] = [[...before], [...after]];
  const same = old.findIndex((char, index) => char !== now[index]);
  const kept = same === -1 ? old.length : same;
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

/** Gibt eine Eingabe an die Engine, wie es der Browser täte. */
const replay = (input: TextInput, field: HTMLElement, held: Held): void => {
  switch (held.type) {
    case "key": {
      const isOpen = field.dispatchEvent(again("keydown", held.event));
      if (isOpen && held.text) input.addText(held.text);
      field.dispatchEvent(again("keyup", held.event));
      return;
    }
    case "text":
      if (held.removed) input.removeText(held.removed);
      if (held.text) input.addText(held.text);
      return;
    case "composed":
      input.onInput(inputEvent("compositionend"));
      return;
    case "paste":
      field.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: held.data, bubbles: true, cancelable: true }),
      );
  }
};

/** Hält Eingaben ins Dokument zurück, solange die Engine keine annimmt. */
export const holdInput = (win: InputWindow, api: BlockingApi): void => {
  const queue: Held[] = [];
  /** `written`: was im Eingabefeld steht und die Engine schon kennt oder hier wartet. */
  const state = { composing: false, replaying: false, written: "" };
  const input = () => win.AscCommon.g_inputContext ?? null;

  const lock = win.AscCommon.CollaborativeEditing;
  const isBlocked = () => api.isLongAction() || lock?.Get_GlobalLock() === true;
  /**
   * Nur ansehen lässt auch die ausgefallene Engine, und ohne Verbindung sagt die Statuszeile, dass
   * nichts ankommt: Dann wartet nichts, sonst erschiene viel später, was längst vergessen ist.
   */
  const isHolding = () =>
    !state.replaying &&
    !api.isViewMode &&
    !api.isActionWithRestriction() &&
    (queue.length > 0 || isBlocked()) &&
    input() !== null;
  const isInField = (event: Event) => event.target === api.getFocusElement();

  /** Nimmt aus dem Eingabefeld, was der Browser gerade hineingeschrieben hat. */
  const take = (field: TextInput): Written => {
    const change = changeOf(state.written, field.getAreaValue());
    if (change.removed || change.text) field.setAreaValue(state.written);
    return change;
  };
  const holdText = (change: Written) => {
    if (change.removed || change.text) queue.push({ type: "text", ...change });
  };

  const flush = () => {
    const field = input();
    if (api.isViewMode) queue.length = 0;
    if (!field || state.composing || state.replaying) return;
    state.replaying = true;
    // Enter oder Einfügen kann selbst wieder sperren; der Rest wartet dann auf dessen Ende.
    while (queue.length > 0 && !isBlocked()) replay(field, api.getFocusElement(), queue.shift() as Held);
    state.replaying = false;
  };

  /** Hört vor der Engine zu und behält das Ereignis, wenn sie es jetzt verwerfen würde. */
  const intercept = <N extends keyof WindowEventMap>(
    name: N,
    hold: (event: WindowEventMap[N], field: TextInput) => void,
  ) =>
    win.addEventListener(
      name,
      (event) => {
        const field = input();
        if (!field || event.defaultPrevented || !isInField(event) || !isHolding()) return;
        if (queue.length === 0 && !field.IsComposition) state.written = field.Text;
        event.stopImmediatePropagation();
        hold(event as WindowEventMap[N], field);
      },
      true,
    );

  // Auch ohne Sperre: Eine Komposition kann vor ihr beginnen und nach ihr enden.
  win.addEventListener(
    "compositionstart",
    () => {
      state.composing = true;
    },
    true,
  );
  win.addEventListener(
    "compositionend",
    () => {
      state.composing = false;
    },
    true,
  );

  intercept("keydown", (event) => {
    if (isComposing(event) || isPaste(event)) return;
    queue.push({ type: "key", event, text: "" });
    if (!mayWrite(event)) event.preventDefault();
  });
  // Ohne die Engine schreibt der Browser den Text; sie selbst verhinderte es in `keypress`.
  intercept("keypress", () => {});
  // Das Loslassen bekommt die Engine mit der Taste.
  intercept("keyup", () => {});
  intercept("compositionstart", () => {});
  intercept("compositionupdate", () => {});
  intercept("compositionend", (_event, field) => {
    if (field.IsComposition) {
      state.written = field.getAreaValue();
      queue.push({ type: "composed" });
    } else {
      holdText(take(field));
    }
    queueMicrotask(flush);
  });
  intercept("input", (_event, field) => {
    if (state.composing) return;
    const change = take(field);
    const last = queue.at(-1);
    if (last?.type === "key" && !last.text && mayWrite(last.event)) last.text = change.text;
    else holdText(change);
  });
  intercept("paste", (event) => {
    if (event.clipboardData) queue.push({ type: "paste", data: copyOf(event.clipboardData) });
    event.preventDefault();
  });

  // Beides kommt, bevor die Engine fertig ist: sync_EndAction in common/apiBase.js meldet das Ende
  // vorher, und nach der Sperre nimmt sie eine abgelehnte Eingabe noch zurück (OnCallback_AskLock).
  api.asc_registerCallback("asc_onEndAction", () => queueMicrotask(flush));
  if (!lock) return;
  const setLock = lock.Set_GlobalLock;
  lock.Set_GlobalLock = function (isLocked) {
    setLock.call(this, isLocked);
    if (!isLocked) queueMicrotask(flush);
  };
};
