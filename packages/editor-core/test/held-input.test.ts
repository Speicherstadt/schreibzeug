import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addWithLock } from "../src/comment-lock";
import { hasUnsavedChanges, initialCoreState, reduceCore } from "../src/core-state";
import { afterHeldInput, hasHeldInput } from "../src/held-commands";
import { holdInput, type TextInput } from "../src/held-input";
import { followRelayLock, type GlobalLock, type RelayApi } from "../src/relay-lock";

const textOf = (codes: number[]) => String.fromCodePoint(...codes);

/** Was die Auswahl versetzt, ohne nach der globalen Sperre zu fragen (word/api.js, slide/api.js). */
const MOVING_COMMANDS = [
  "asc_EditSelectAll",
  "asc_selectComment",
  "asc_GetNextRevisionsChange",
  "asc_GetPrevRevisionsChange",
  "asc_AcceptChangesBySelection",
  "asc_RejectChangesBySelection",
  "GoToHeader",
  "GoToFooter",
  "asc_CancelHdrFtrEditing",
  "asc_UpdateTableOfContents",
  "AddShapeOnCurrentPage",
];

/**
 * Eine Engine, die in `log` schreibt, was bei ihr ankommt, und sich sperrt wie sdkjs: Enter fragt das
 * Relay und leert ihr Eingabefeld samt Fokus (common/text_input2.js clear).
 */
const engineOf = (
  field: HTMLElement = document.createElement("textarea"),
  askLock: RelayApi["CoAuthoringApi"]["askLock"] = () => {},
  /** Die Formelleiste, die nur die Tabelle hat. */
  bar?: HTMLTextAreaElement,
) => {
  field.tabIndex = 0;
  document.body.replaceChildren(field, ...(bar ? [bar] : []));
  field.focus();
  const log: string[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const flags = { busy: false, locks: 0, offline: false, missingFonts: "", taken: false };
  const history = { Points: ["davor"], Index: 0 };
  // Wie in der Engine bleibt es dieselbe Sperre.
  const paragraph = {
    Lock: {
      Is_Locked: () => flags.taken,
      Set_Type: (type: number) => {
        flags.taken = type !== 1;
      },
    },
  };
  const area = {
    get: () => (field instanceof HTMLTextAreaElement ? field.value : (field.textContent ?? "")),
    set: (value: string) => {
      if (field instanceof HTMLTextAreaElement) field.value = value;
      else field.textContent = value;
    },
  };
  const lock: GlobalLock = {
    Get_GlobalLock: () => flags.locks > 0,
    Set_GlobalLock: (isLocked) => {
      flags.locks = Math.max(0, flags.locks + (isLocked ? 1 : -1));
    },
  };
  const input: TextInput = {
    Text: "",
    IsComposition: false,
    getAreaValue: area.get,
    removeText: (length) => log.push(`Rücktaste ×${length}`),
    onInput: ({ type }) => {
      if (type !== "input") return log.push(type);
      // Was im Feld dazugekommen ist, schreibt sie ins Dokument und merkt sich das Feld.
      const { Text } = input;
      input.Text = area.get();
      return log.push(
        input.Text.startsWith(Text)
          ? `Text ${input.Text.slice(Text.length)}`
          : `statt ${Text}: ${input.Text}`,
      );
    },
  };
  const api = {
    isViewMode: false,
    isLongAction: () => flags.busy,
    isActionWithRestriction: () => flags.offline,
    getFocusElement: () => field,
    asc_enterText: (codes: number[]) => log.push(`Text ${textOf(codes)}`),
    Copy: () => Boolean(log.push("Kopieren")),
    asc_findText: () => log.push("Suchen"),
    asc_replaceText: () => Boolean(log.push("Ersetzen")),
    asc_endFindText: () => {
      log.push("Suche beenden");
    },
    ...Object.fromEntries(MOVING_COMMANDS.map((name) => [name, () => log.push(name)])),
    asc_registerCallback: (name: string, callback: () => void) => {
      listeners[name] = [...(listeners[name] ?? []), callback];
    },
    CoAuthoringApi: { askLock },
    WordControl: {
      m_oLogicDocument: {
        GetCurrentParagraph: () => [paragraph],
      },
    },
    forceSaveUndoRequest: false,
  };
  const tell = async (name: string) => {
    for (const listener of listeners[name] ?? []) listener();
    await Promise.resolve();
  };
  /** Wie OnEnd_CheckLock: fragen, dann sperren. */
  const askRelay = () => {
    api.CoAuthoringApi.askLock();
    lock.Set_GlobalLock(true);
  };
  const setBusy = async (isBusy: boolean) => {
    flags.busy = isBusy;
    await tell(isBusy ? "asc_onStartAction" : "asc_onEndAction");
  };
  field.addEventListener("keydown", (event) => {
    log.push(`${event.ctrlKey ? "Strg+" : ""}${event.key}`);
    // Enter und Kürzel verarbeitet die Engine selbst, Buchstaben schreibt der Browser.
    if (event.key.length > 1 || (event.ctrlKey && !event.altKey)) event.preventDefault();
    if (event.key !== "Enter") return;
    input.Text = "";
    area.set("");
    field.focus();
    askRelay();
  });
  const fonts = {
    CallbackObj: { _callback: null as unknown },
    checkTextLight: (codes: number[]) => [...textOf(codes)].some((char) => flags.missingFonts.includes(char)),
    loadFonts: () => {
      log.push("Schriften laden");
      flags.busy = true;
    },
  };
  Object.assign(window, {
    AscCommon: { g_inputContext: input, CollaborativeEditing: lock, History: history },
    AscFonts: { FontPickerByCharacter: fonts },
  });
  /** Was der Editor erfährt: ob Getipptes wartet. */
  const told: boolean[] = [];
  holdInput(window as unknown as Parameters<typeof holdInput>[0], api, bar, (isHeld) => told.push(isHeld));
  return {
    log,
    told,
    /** Der Absatz gehört jemand anderem, oder nicht mehr. */
    setTaken: (isTaken: boolean) => {
      flags.taken = isTaken;
    },
    history,
    api,
    flags,
    fonts,
    lock,
    input,
    field,
    area,
    askRelay,
    setBusy,
    /** Die Antwort des Relays. */
    answer: async () => {
      lock.Set_GlobalLock(false);
      await Promise.resolve();
    },
    /** Eine Taste, zu der der Browser `text` ins Feld schreibt, wenn niemand sie verhindert. */
    press: (key: string, text = "", init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      if (field.dispatchEvent(event) && text) {
        area.set(area.get() + text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return event;
    },
    /** Ein Wort einer Eingabemethode; dazwischen steht `value` im Feld. */
    compose: (step: "compositionstart" | "compositionend", value: string) => {
      area.set(value);
      field.dispatchEvent(new CompositionEvent(step, { bubbles: true }));
    },
    /** Was eine Bildschirmtastatur ohne Taste ändert. */
    change: (value: string) => {
      area.set(value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
  };
};

/** Zu zweit an einem freien Absatz: Die Engine bekommt jede Sperre sofort. */
const commentIn = ({ api, lock, log }: ReturnType<typeof engineOf>) => {
  const text = Object.assign(api.WordControl.m_oLogicDocument, {
    CanAddComment: () => true,
    IsEditCommentsMode: () => false,
    Document_Is_SelectionLocked: (
      _t: number,
      _d: null,
      _f: false,
      _i: boolean,
      done: (no: boolean) => void,
    ) => {
      done(lock.Get_GlobalLock());
      return true;
    },
  });
  const common = {
    changestype_Paragraph_Content: 1,
    c_oAscLockTypes: { kLockTypeMine: 2 },
    g_oTableId: { Get_ById: () => null },
    CollaborativeEditing: Object.assign(lock, { isCollaboration: () => true, Add_Unlock2: () => {} }),
  };
  const editor = { ...api, WordControl: { m_oLogicDocument: text } };
  // Dieselbe API wie in holdInput: Daran hängt, wer auf wen wartet.
  return addWithLock({ AscCommon: common }, Object.assign(api, editor), () => {
    log.push("Kommentar");
    return "id";
  });
};

describe("holdInput", () => {
  let engine: ReturnType<typeof engineOf>;
  beforeEach(() => {
    engine = engineOf();
  });
  // Alle hören am selben Fenster: Keine lässt etwas warten, wenn die nächste kommt.
  afterEach(async () => {
    engine.api.isViewMode = true;
    await engine.setBusy(false);
  });

  it("leaves the input alone while the engine takes it", () => {
    engine.press("a", "a");
    expect(engine.log).toEqual(["a"]);
    expect(engine.area.get()).toBe("a");
  });

  it("hands keys and text over in order once the engine takes them again", async () => {
    await engine.setBusy(true);
    engine.press("a", "a");
    engine.press("Backspace");
    engine.press("b", "", { ctrlKey: true });
    engine.press("c", "c");
    expect(engine.log).toEqual([]);
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "Text a", "Backspace", "Strg+b", "c", "Text c"]);
    expect(engine.area.get()).toBe("");
  });

  it("stops at a key that asks the relay, and writes nothing twice after it", async () => {
    engine.input.Text = "ab";
    engine.area.set("ab");
    await engine.setBusy(true);
    engine.press("Enter");
    engine.press("c", "c");
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Enter"]);
    // Was jetzt kommt, stellt sich hinten an; das Feld hat die Engine inzwischen geleert.
    engine.press("d", "d");
    expect(engine.area.get()).toBe("");
    await engine.answer();
    expect(engine.log).toEqual(["Enter", "c", "Text c", "d", "Text d"]);
  });

  it("takes what was typed before a comment first", async () => {
    engine.press("Enter");
    engine.press("ArrowDown");
    engine.press("c", "c");
    const added = commentIn(engine);
    await engine.answer();
    await expect(added).resolves.toBe("id");
    await new Promise((done) => setTimeout(done, 20));
    expect(engine.log).toEqual(["Enter", "ArrowDown", "c", "Text c", "Kommentar"]);
  });

  it("waits for the font of a new character, but asks for it only once", async () => {
    engine.flags.missingFonts = "你";
    await engine.setBusy(true);
    engine.change("你");
    engine.press("Enter");
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Schriften laden"]);
    // Auch wenn es sie nicht gibt, geht es danach weiter.
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Schriften laden", "Text 你", "Enter"]);
  });

  it("keeps a character whose font is missing itself, so that a click elsewhere comes after it", async () => {
    engine.flags.missingFonts = "你";
    engine.input.Text = "ab";
    engine.change("ab你");
    // Im Eingabefeld der Engine ginge es verloren, sobald der Fokus woanders ist.
    expect(engine.area.get()).toBe("ab");
    expect(engine.log).toEqual(["Schriften laden"]);
    expect(hasHeldInput(engine.api)).toBe(true);
    // Was dabei selbst einen Befehl ruft, wartet nicht noch einmal.
    afterHeldInput(engine.api, () => {
      engine.log.push("anderes Blatt");
      afterHeldInput(engine.api, () => engine.log.push("darin"));
    });
    engine.press("b", "b");
    expect(engine.log).toEqual(["Schriften laden"]);
    engine.flags.missingFonts = "";
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Schriften laden", "Text 你", "anderes Blatt", "darin", "b", "Text b"]);
    // Die Engine kennt das Zeichen in ihrem Feld; nur so kann eine Bildschirmtastatur es löschen.
    expect(engine.input.Text).toBe("ab你");
    expect(engine.area.get()).toBe("ab你");
  });

  it("puts such a character in place of what a keyboard replaces, unless the field was cleared since", async () => {
    for (const [cleared, expected] of [
      [false, "statt ni: 你"],
      [true, "Text 你"],
    ] as const) {
      engine.flags.missingFonts = "你";
      engine.input.Text = "ni";
      engine.change("你");
      if (cleared) {
        engine.input.Text = "";
        engine.area.set("");
      }
      engine.flags.missingFonts = "";
      await engine.setBusy(false);
      expect(engine.log.at(-1)).toBe(expected);
    }
  });

  it("leaves a line break to the engine, which drops it, and a word still being composed", () => {
    engine.flags.missingFonts = "\n你";
    engine.change("\n");
    expect(engine.area.get()).toBe("\n");
    engine.compose("compositionstart", "你");
    engine.field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    expect(engine.area.get()).toBe("你");
    expect(engine.log).toEqual([]);
    engine.compose("compositionend", "");
  });

  it("copies in a spreadsheet as well", async () => {
    Object.assign(engine.api, { Copy: undefined, asc_Copy: () => engine.log.push("Zellen kopieren") });
    await engine.setBusy(true);
    engine.press("a", "a");
    engine.press("c", "", { ctrlKey: true });
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "Text a", "Zellen kopieren"]);
  });

  it("writes what the browser makes of a key, such as AltGr+E", async () => {
    await engine.setBusy(true);
    engine.press("€", "€", { ctrlKey: true, altKey: true });
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Strg+€", "Text €"]);
  });

  it("takes back what a keyboard replaces in text the engine already has", async () => {
    engine.input.Text = "teh";
    engine.area.set("teh");
    await engine.setBusy(true);
    engine.change("the");
    expect(engine.area.get()).toBe("teh");
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Rücktaste ×2", "Text he"]);
  });

  it("reads ordinary spaces and signs from the iPhone's editable element", async () => {
    engine = engineOf(document.createElement("div"));
    await engine.setBusy(true);
    engine.change("a\u00a0<b");
    expect(engine.area.get()).toBe("");
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Text a <b"]);
  });

  it("holds nothing in a view that is locked until the person leaves it", () => {
    // „Endgültig“, „Original“, Vorschau eines Serienbriefs: gesperrt, ohne das Relay zu fragen.
    engine.lock.Set_GlobalLock(true);
    engine.press("a");
    expect(engine.log).toEqual(["a"]);
  });

  it("does not take such a view for a lock the relay was asked for before", async () => {
    engine.api.CoAuthoringApi.askLock();
    await Promise.resolve();
    engine.lock.Set_GlobalLock(true);
    engine.press("a");
    expect(engine.log).toEqual(["a"]);
  });

  it("leaves the focus where it went meanwhile", async () => {
    const other = document.createElement("input");
    document.body.append(other);
    await engine.setBusy(true);
    engine.press("Enter");
    other.focus();
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Enter"]);
    expect(document.activeElement).toBe(other);
    engine.field.focus();
    expect(document.activeElement).toBe(engine.field);
  });

  it("copies at once while only the relay is awaited, otherwise in turn", async () => {
    engine.askRelay();
    engine.press("c", "", { ctrlKey: true });
    expect(engine.log).toEqual(["Strg+c"]);
    engine.press("a", "a");
    engine.press("c", "", { metaKey: true });
    await engine.answer();
    expect(engine.log).toEqual(["Strg+c", "a", "Text a", "Kopieren"]);
  });

  it("takes Strg+Alt+V for the shortcut it is, not for a paste", async () => {
    await engine.setBusy(true);
    engine.press("v", "", { ctrlKey: true, altKey: true });
    engine.press("v", "", { ctrlKey: true });
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Strg+v"]);
  });

  it("forgets what waited when the engine fails", async () => {
    await engine.setBusy(true);
    engine.press("a", "a");
    engine.api.isViewMode = true;
    engine.press("b");
    expect(engine.log).toEqual(["b"]);
    await engine.setBusy(false);
    engine.api.isViewMode = false;
    await engine.setBusy(false);
    expect(engine.log).toEqual(["b"]);
  });

  it("forgets what waited when the connection is lost, and holds nothing until it is back", async () => {
    engine.askRelay();
    engine.press("a", "a");
    // Wie sync_StartAction: erst die Meldung, dann der neue Zustand.
    const told = engine.setBusy(false);
    engine.flags.offline = true;
    await told;
    engine.press("b");
    engine.flags.offline = false;
    await engine.answer();
    expect(engine.log).toEqual(["b"]);
  });

  it("goes on holding after the engine threw while taking something", async () => {
    engine.api.asc_enterText = () => {
      throw new Error("Absicht");
    };
    await engine.setBusy(true);
    engine.press("a", "a");
    const failed = new Promise((resolve) => process.once("uncaughtException", resolve));
    await engine.setBusy(false);
    await failed;
    engine.api.asc_enterText = (codes) => engine.log.push(`Text ${textOf(codes)}`);
    await engine.setBusy(true);
    engine.press("b", "b");
    expect(engine.log).toEqual(["a"]);
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "b", "Text b"]);
  });

  it("keeps a click from moving the cursor before what was typed is there", async () => {
    const click = () => {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    engine.askRelay();
    expect(click()).toBe(false);
    engine.press("a", "a");
    expect(click()).toBe(true);
    await engine.answer();
    expect(click()).toBe(false);
  });

  it("does not touch the keys of another field", async () => {
    const other = document.createElement("input");
    document.body.append(other);
    await engine.setBusy(true);
    const event = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
    other.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  /** Ein Wort, das die Engine schon vor der Sperre kennt und das in ihr fertig wird. */
  const finishWordWhileBusy = async () => {
    engine.compose("compositionstart", "n");
    engine.input.IsComposition = true;
    await engine.setBusy(true);
    engine.compose("compositionend", "你");
  };

  it("takes nothing back from what is typed after such a word and Enter", async () => {
    await finishWordWhileBusy();
    engine.press("Enter");
    engine.press("c", "c");
    await engine.setBusy(false);
    // Enter hat das Feld geleert, der Rest wartet noch auf das Relay.
    engine.press("d", "d");
    await engine.answer();
    expect(engine.log).toEqual(["compositionend", "Enter", "c", "Text c", "d", "Text d"]);
  });

  it("keeps a second word behind the Enter before it", async () => {
    const words: string[] = [];
    engine.input.onInput = () => {
      words.push(engine.area.get());
      engine.input.IsComposition = false;
    };
    await finishWordWhileBusy();
    engine.press("Enter");
    engine.compose("compositionstart", "你h");
    engine.compose("compositionend", "你好");
    await engine.setBusy(false);
    await engine.answer();
    expect(words).toEqual(["你"]);
    expect(engine.log).toEqual(["Enter", "Text 好"]);
  });

  it("loads the font of such a word before the engine finishes it", async () => {
    engine.flags.missingFonts = "你";
    await finishWordWhileBusy();
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Schriften laden"]);
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Schriften laden", "compositionend"]);
  });

  it("tells the engine's window that it failed, and hands over the rest", async () => {
    const { asc_enterText } = engine.api;
    engine.api.asc_enterText = () => {
      engine.api.asc_enterText = asc_enterText;
      throw new Error("Absicht");
    };
    const reported = vi.spyOn(window, "reportError").mockImplementation(() => {});
    await engine.setBusy(true);
    engine.press("a", "a");
    engine.press("b", "b");
    await engine.setBusy(false);
    await Promise.resolve();
    expect(reported).toHaveBeenCalledWith(new Error("Absicht"));
    expect(engine.log).toEqual(["a", "b", "Text b"]);
    reported.mockRestore();
  });

  it("lets a click through once the engine only shows the document", () => {
    engine.askRelay();
    engine.press("a", "a");
    engine.api.isViewMode = true;
    const click = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it("searches after what was typed before", async () => {
    await engine.setBusy(true);
    engine.press("a", "a");
    engine.api.asc_findText();
    engine.api.asc_replaceText();
    engine.api.asc_endFindText();
    expect(engine.log).toEqual([]);
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "Text a", "Suchen", "Ersetzen", "Suche beenden"]);
    expect(engine.api.asc_findText()).toBe(6);
  });

  it("runs commands that move the selection after what was typed before", async () => {
    const api = engine.api as unknown as Record<string, () => void>;
    await engine.setBusy(true);
    engine.press("a", "a");
    for (const name of MOVING_COMMANDS) api[name]?.();
    expect(engine.log).toEqual([]);
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "Text a", ...MOVING_COMMANDS]);
    api.asc_EditSelectAll?.();
    expect(engine.log.at(-1)).toBe("asc_EditSelectAll");
    expect(engine.log).toHaveLength(MOVING_COMMANDS.length + 3);
  });

  describe("the formula bar of a spreadsheet", () => {
    const inBar = (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      bar.dispatchEvent(event);
      return event;
    };
    let bar: HTMLTextAreaElement;
    beforeEach(async () => {
      engine.api.isViewMode = true;
      bar = document.createElement("textarea");
      engine = engineOf(undefined, undefined, bar);
      bar.addEventListener("keydown", ({ key }) => engine.log.push(`Leiste ${key}`));
      bar.focus();
    });
    /** Die Engine übernimmt den Text der Leiste, wenn die Schrift da ist (CellEditorView.js _onInputTextArea). */
    const loadFont = async () => {
      engine.fonts.CallbackObj._callback = () => {};
      await engine.setBusy(true);
    };
    const fontIsThere = async () => {
      engine.fonts.CallbackObj._callback = null;
      await engine.setBusy(false);
    };

    it("ends only once its text is there, and what follows goes into the next cell", async () => {
      await loadFont();
      expect(inBar("Enter").defaultPrevented).toBe(true);
      expect(inBar("u").defaultPrevented).toBe(true);
      inBar("Tab");
      expect(engine.log).toEqual([]);
      await fontIsThere();
      expect(engine.log).toEqual(["Leiste Enter", "u", "Text u", "Tab"]);
    });

    it("lets commands wait for its text", async () => {
      await loadFont();
      afterHeldInput(engine.api, () => engine.log.push("anderes Blatt"));
      expect(engine.log).toEqual([]);
      await fontIsThere();
      expect(engine.log).toEqual(["anderes Blatt"]);
    });

    it("goes on taking text meanwhile", async () => {
      await loadFont();
      for (const key of ["a", "Backspace", "ArrowLeft"]) expect(inBar(key).defaultPrevented).toBe(false);
      // Alt+Enter beginnt nur eine neue Zeile.
      expect(inBar("Enter", { altKey: true }).defaultPrevented).toBe(false);
      await fontIsThere();
      expect(engine.log).toEqual(["Leiste a", "Leiste Backspace", "Leiste ArrowLeft", "Leiste Enter"]);
    });

    it("is left alone while the engine is busy with something else", async () => {
      await engine.setBusy(true);
      expect(inBar("Enter").defaultPrevented).toBe(false);
      await engine.setBusy(false);
      expect(engine.log).toEqual(["Leiste Enter"]);
    });

    it("gives the focus back to the sheet", async () => {
      const [field] = document.body.children as unknown as [HTMLElement];
      bar.addEventListener("keydown", () => field.focus());
      await loadFont();
      inBar("Enter");
      await fontIsThere();
      expect(document.activeElement).toBe(field);
    });
  });

  describe("presses", () => {
    const point = (name: string, init: PointerEventInit = {}) =>
      document.body.dispatchEvent(
        new PointerEvent(name, { bubbles: true, cancelable: true, pointerType: "touch", ...init }),
      );
    beforeEach(() => {
      for (const name of ["pointerdown", "pointerup"])
        document.body.addEventListener(name, (event) =>
          engine.log.push(`${name} ${(event as PointerEvent).clientX}`),
        );
    });
    afterEach(() => document.body.replaceWith(document.createElement("body")));

    it("gives a press its turn after what was typed before, and before what comes after", async () => {
      engine.askRelay();
      engine.press("a", "a");
      point("pointerdown", { clientX: 5 });
      point("pointerup", { clientX: 6 });
      engine.press("b", "b");
      expect(engine.log).toEqual([]);
      await engine.answer();
      expect(engine.log).toEqual(["a", "Text a", "pointerdown 5", "pointerup 6", "b", "Text b"]);
    });

    it("hands a press over at its release when nothing waits any more", async () => {
      engine.askRelay();
      engine.press("a", "a");
      point("pointerdown", { clientX: 5 });
      await engine.answer();
      expect(engine.log).toEqual(["a", "Text a"]);
      point("pointerup", { clientX: 5 });
      point("pointerdown", { clientX: 7 });
      expect(engine.log.slice(2)).toEqual(["pointerdown 5", "pointerup 5", "pointerdown 7"]);
    });

    it("takes neither a swipe nor the right button for a click", async () => {
      engine.askRelay();
      engine.press("a", "a");
      point("pointerdown", { clientX: 5 });
      point("pointerup", { clientX: 60 });
      point("pointerdown", { pointerType: "mouse", button: 2 });
      point("pointerup", { pointerType: "mouse", button: 2 });
      await engine.answer();
      expect(engine.log).toEqual(["a", "Text a"]);
    });
  });

  it("goes on after a word whose end the browser never told", async () => {
    engine.compose("compositionstart", "Ha");
    // Die Engine leert ihr Feld, wenn der Finger mitten im Wort tippt (Android).
    engine.area.set("");
    await engine.setBusy(true);
    engine.press("Enter");
    engine.press("1", "1");
    await engine.setBusy(false);
    await engine.answer();
    await new Promise((resolve) => setTimeout(resolve));
    expect(engine.log).toEqual(["Enter", "1", "Text 1"]);
  });

  it("knows Strg+Einfg as copy", async () => {
    engine.askRelay();
    engine.press("Insert", "", { ctrlKey: true });
    expect(engine.log).toEqual(["Strg+Insert"]);
    engine.press("a", "a");
    engine.press("Insert", "", { ctrlKey: true });
    await engine.answer();
    expect(engine.log).toEqual(["Strg+Insert", "a", "Text a", "Kopieren"]);
  });

  it("drops cutting and pasting, whichever keys or menu they come from", async () => {
    const reached: string[] = [];
    for (const name of ["cut", "paste"]) engine.field.addEventListener(name, () => reached.push(name));
    await engine.setBusy(true);
    engine.press("a", "a");
    const keys = [
      engine.press("x", "", { ctrlKey: true }),
      engine.press("v", "", { metaKey: true }),
      engine.press("Delete", "", { shiftKey: true }),
      engine.press("Insert", "", { shiftKey: true }),
      engine.press("м", "", { ctrlKey: true, code: "KeyV", keyCode: 86 }),
    ];
    // Verhindert, sonst machte der Browser ein `cut` oder `paste` daraus.
    expect(keys.map((event) => event.defaultPrevented)).toEqual(keys.map(() => true));
    // Aus dem Menü des Browsers kommen sie ohne Taste.
    for (const name of ["cut", "paste"]) {
      const event = new Event(name, { bubbles: true, cancelable: true });
      engine.field.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    engine.press("b", "b");
    await engine.setBusy(false);
    expect(engine.log).toEqual(["a", "Text a", "b", "Text b"]);
    expect(reached).toEqual([]);
  });

  it("leaves Strg+Umschalt+C to the engine", async () => {
    await engine.setBusy(true);
    engine.press("C", "", { ctrlKey: true, shiftKey: true });
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Strg+C"]);
  });

  it("lets the engine know at once that a key was released", () => {
    const released: string[] = [];
    engine.field.addEventListener("keyup", (event) => released.push(event.key));
    engine.askRelay();
    engine.field.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", bubbles: true }));
    expect(released).toEqual(["Control"]);
  });

  it("waits for the relay's answer although others' changes come in between", async () => {
    const answers: (() => void)[] = [];
    engine = engineOf(undefined, (_ids, answer) => answers.push(() => answer?.({ lock: {} })));
    engine.api.CoAuthoringApi.askLock(["1"], () => engine.lock.Set_GlobalLock(false));
    engine.lock.Set_GlobalLock(true);
    engine.press("a", "a");
    // Wie Apply_Changes vor dem Speichern, auch wie eine Trennung und ihr Ende.
    engine.lock.Set_GlobalLock(true);
    await engine.setBusy(true);
    engine.lock.Set_GlobalLock(false);
    await engine.setBusy(false);
    engine.press("b", "b");
    expect(engine.log).toEqual([]);
    for (const answer of answers) answer();
    await Promise.resolve();
    expect(engine.log).toEqual(["a", "Text a", "b", "Text b"]);
  });

  it("holds nothing in a locked view once a lock asked for before was answered", async () => {
    const answers: (() => void)[] = [];
    engine = engineOf(undefined, (_ids, answer) => answers.push(() => answer?.({ lock: {} })));
    engine.api.CoAuthoringApi.askLock(["1"], () => engine.lock.Set_GlobalLock(false));
    engine.lock.Set_GlobalLock(true);
    for (const answer of answers) answer();
    await Promise.resolve();
    engine.lock.Set_GlobalLock(true);
    engine.press("a");
    expect(engine.log).toEqual(["a"]);
  });

  it("waits while undoing first has to save", async () => {
    engine.lock.Set_GlobalLock(true);
    engine.api.forceSaveUndoRequest = true;
    engine.press("a", "a");
    expect(engine.log).toEqual([]);
    await engine.answer();
    engine.api.forceSaveUndoRequest = false;
    expect(engine.log).toEqual(["a", "Text a"]);
  });

  it("knows copy on a keyboard that writes Cyrillic", async () => {
    await engine.setBusy(true);
    engine.press("с", "", { ctrlKey: true, code: "KeyC", keyCode: 67 });
    await engine.setBusy(false);
    expect(engine.log).toEqual(["Kopieren"]);
  });

  it("copies at once although Strg itself was pressed first", () => {
    engine.askRelay();
    engine.press("Control", "", { ctrlKey: true });
    engine.press("c", "", { ctrlKey: true });
    expect(engine.log).toEqual(["Strg+Control", "Strg+c"]);
  });

  describe("while the paragraph belongs to someone else", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("keeps text and Enter until it is free and hands them over in order", async () => {
      engine.setTaken(true);
      engine.press("a", "a");
      engine.press("Enter");
      engine.press("b", "b");
      expect(engine.log).toEqual([]);
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      // Enter fragt das Relay; bis zur Antwort wartet der Rest wie sonst.
      expect(engine.log).toEqual(["a", "Text a", "Enter"]);
      await engine.answer();
      expect(engine.log.slice(3)).toEqual(["b", "Text b"]);
    });

    it("counts as unsaved until it is in the document", () => {
      engine.setTaken(true);
      engine.press("a", "a");
      engine.press("b", "b");
      expect(engine.told).toEqual([true]);
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      expect(engine.log).toEqual(["a", "Text a", "b", "Text b"]);
      expect(engine.told).toEqual([true, false]);
      expect(hasUnsavedChanges(reduceCore(initialCoreState, { type: "held", value: true }))).toBe(true);
    });

    it("no longer counts as unsaved once it is dropped with the connection", async () => {
      engine.setTaken(true);
      engine.press("a", "a");
      engine.flags.offline = true;
      await engine.setBusy(true);
      expect(engine.told).toEqual([true, false]);
    });

    it("lets the person move, copy, save and undo there", () => {
      engine.setTaken(true);
      for (const key of ["ArrowLeft", "End", "F5", "Escape"]) engine.press(key);
      for (const key of ["a", "c", "s", "z"]) engine.press(key, "", { ctrlKey: true });
      expect(engine.log).toEqual([
        "ArrowLeft",
        "End",
        "F5",
        "Escape",
        "Strg+a",
        "Strg+c",
        "Strg+s",
        "Strg+z",
      ]);
      engine.press("b", "", { ctrlKey: true });
      engine.press("ArrowLeft");
      expect(engine.log).toHaveLength(8);
    });

    it("keeps what an on-screen keyboard or an input method writes", () => {
      engine.setTaken(true);
      engine.change("Wort");
      engine.compose("compositionstart", "n");
      engine.compose("compositionend", "你");
      expect(engine.log).toEqual([]);
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      expect(engine.log).toEqual(["Text Wort", "Text 你"]);
    });

    it("hands over text that came without a key, such as dictation, once it is free", () => {
      engine.setTaken(true);
      engine.change("Wort");
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      expect(engine.log).toEqual(["Text Wort"]);
    });

    it("keeps text that waited for its font until the paragraph is free", async () => {
      engine.flags.missingFonts = "„";
      engine.change("„");
      engine.setTaken(true);
      engine.flags.missingFonts = "";
      await engine.setBusy(false);
      vi.advanceTimersByTime(200);
      expect(engine.log).toEqual(["Schriften laden"]);
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      expect(engine.log).toEqual(["Schriften laden", "Text „"]);
    });

    it("goes on looking while others' changes arrive in between", async () => {
      engine.setTaken(true);
      engine.press("a", "a");
      await engine.setBusy(true);
      vi.advanceTimersByTime(200);
      engine.flags.busy = false;
      engine.setTaken(false);
      vi.advanceTimersByTime(40);
      expect(engine.log).toEqual(["a", "Text a"]);
    });

    it("frees it in this copy after ten seconds, so the text is not lost", () => {
      engine.setTaken(true);
      engine.press("a", "a");
      vi.advanceTimersByTime(5_000);
      engine.press("b", "b");
      vi.advanceTimersByTime(4_900);
      expect(engine.log).toEqual([]);
      vi.advanceTimersByTime(200);
      expect(engine.log).toEqual(["a", "Text a", "b", "Text b"]);
      engine.press("c", "c");
      expect(engine.log.slice(4)).toEqual(["c"]);
    });

    it("refuses what needs a lock in a freed paragraph without asking the relay, until the engine knows it is free", () => {
      const asked: unknown[] = [];
      engine = engineOf(undefined, (ids) => asked.push(ids));
      const { api } = engine;
      const text = api.WordControl.m_oLogicDocument;
      const { Lock: lock } = text.GetCurrentParagraph()[0] as { Lock: { Check?: (id: string) => void } };
      engine.setTaken(true);
      engine.press("a", "a");
      vi.advanceTimersByTime(10_100);
      lock.Check?.("663");
      const answers: unknown[] = [];
      api.CoAuthoringApi.askLock(["663"], (answer) => answers.push(answer));
      expect(answers).toEqual([]);
      vi.advanceTimersByTime(100);
      expect(answers).toEqual([{ error: "freed-lock" }]);
      expect(asked).toEqual([]);
      api.CoAuthoringApi.askLock(["700"]);
      text.GetCurrentParagraph()[0]?.Lock.Set_Type(1);
      api.CoAuthoringApi.askLock(["663"]);
      expect(asked).toEqual([["700"], ["663"]]);
    });
  });

  it("presses a refused Enter again before the comment that came after it", async () => {
    const answers: ((result: unknown) => void)[] = [];
    engine = engineOf(undefined, (_ids, answer) => {
      if (answer) answers.push(answer);
    });
    const { api, lock, history } = engine;
    const { askLock } = api.CoAuthoringApi;
    api.CoAuthoringApi.askLock = function (ids) {
      askLock.call(this, ids, (result) => {
        lock.Set_GlobalLock(false);
        if ((result as { error?: string }).error) history.Index -= 1;
      });
      history.Points.push("Enter");
      history.Index += 1;
    };
    engine.press("Enter");
    const added = commentIn(engine);
    answers.shift()?.({ error: "Already locked by Ben" });
    await new Promise((done) => setTimeout(done, 100));
    answers.shift()?.({ lock: {} });
    await expect(added).resolves.toBe("id");
    await new Promise((done) => setTimeout(done, 20));
    expect(engine.log).toEqual(["Enter", "Enter", "Kommentar"]);
  });

  describe("when the relay refuses a lock", () => {
    let refuseNext: (error: string) => void = () => {};
    const refusedWith = async (error: string, undoes: boolean) => {
      const answers: ((result: unknown) => void)[] = [];
      engine = engineOf(undefined, (_ids, answer) => answers.push((result) => answer?.(result)));
      const { api, lock, history } = engine;
      const { askLock } = api.CoAuthoringApi;
      // Wie OnCallback_AskLock: erst frei, dann nimmt die Engine den Schritt zurück.
      api.CoAuthoringApi.askLock = function (ids) {
        askLock.call(this, ids, () => {
          lock.Set_GlobalLock(false);
          if (undoes) history.Index -= 1;
        });
        history.Points.push("Enter");
        history.Index += 1;
      };
      engine.press("Enter");
      engine.press("b", "b");
      refuseNext = (again) => answers.shift()?.({ error: again });
      refuseNext(error);
      await Promise.resolve();
      return engine.log;
    };

    it("presses the key the engine took back once more, before what came after it", async () => {
      expect(await refusedWith("Already locked by Ben", true)).toEqual(["Enter", "Enter"]);
      engine.api.isViewMode = true;
    });

    it("knows the refusal of a lock someone else asked for at the same time", async () => {
      expect(await refusedWith("12-lock", true)).toEqual(["Enter", "Enter"]);
      engine.api.isViewMode = true;
    });

    it("gives up a key that is refused every time, and goes on with what came after it", async () => {
      await refusedWith("12-lock", true);
      for (let i = 0; i < 20; i++) {
        refuseNext("12-lock");
        await Promise.resolve();
      }
      expect(engine.log).toEqual([...Array(11).fill("Enter"), "b", "Text b"]);
    });

    it("counts refusals for each key the person presses anew", async () => {
      await refusedWith("12-lock", true);
      for (let i = 0; i < 12; i++) {
        refuseNext("");
        await Promise.resolve();
        engine.log.length = 0;
        engine.press("Enter");
        refuseNext("12-lock");
        await Promise.resolve();
        expect(engine.log).toEqual(["Enter", "Enter"]);
      }
      engine.api.isViewMode = true;
    });

    it("does not press it twice if the engine kept it, or if nobody answered", async () => {
      expect(await refusedWith("Already locked by Ben", false)).toEqual(["Enter", "b", "Text b"]);
      expect(await refusedWith("Timed out", true)).toEqual(["Enter", "b", "Text b"]);
    });

    it("does not press a key again for a button's lock that is refused later", async () => {
      const answers: ((result: unknown) => void)[] = [];
      engine = engineOf(undefined, (_ids, answer) => answers.push((result) => answer?.(result)));
      const { api, lock, history } = engine;
      // Pfeil: Die Engine fragt dabei nichts. Danach drückt die Person „Fett“ in der Symbolleiste.
      engine.press("ArrowLeft");
      await new Promise((resolve) => setTimeout(resolve, 5));
      api.CoAuthoringApi.askLock(undefined, () => {
        lock.Set_GlobalLock(false);
        history.Index -= 1;
      });
      lock.Set_GlobalLock(true);
      history.Points.push("Fett");
      history.Index += 1;
      answers[0]?.({ error: "12-lock" });
      await Promise.resolve();
      expect(engine.log).toEqual(["ArrowLeft"]);
    });

    it("presses Enter once if the engine took back only the correction that came with it", async () => {
      const answers: ((result: unknown) => void)[] = [];
      engine = engineOf(undefined, (_ids, answer) => answers.push((result) => answer?.(result)));
      const { api, lock, history } = engine;
      const { askLock } = api.CoAuthoringApi;
      api.CoAuthoringApi.askLock = function (ids) {
        askLock.call(this, ids, () => {
          lock.Set_GlobalLock(false);
          // OnCallback_AskLock nimmt genau einen Schritt zurück und vergisst ihn (Clear_Redo).
          history.Index -= 1;
          history.Points.length = history.Index + 1;
        });
        // Enter und dahinter die Autokorrektur (word/Editor/Document.js controller_AddNewParagraph).
        history.Points.push("Enter", "Autokorrektur");
        history.Index += 2;
      };
      engine.press("Enter");
      engine.press("b", "b");
      answers.shift()?.({ error: "Already locked by Ben" });
      await Promise.resolve();
      expect(engine.log).toEqual(["Enter", "b", "Text b"]);
    });
  });

  it("presses no key again in a spreadsheet, which asks before it changes anything", () => {
    const history = { Points: ["davor"], Index: 0 };
    const refused: KeyboardEvent[] = [];
    const answers: ((result: unknown) => void)[] = [];
    const api = {
      isLongAction: () => false,
      CoAuthoringApi: {
        askLock: (_ids?: unknown, answer?: (result: unknown) => void) => {
          if (answer) answers.push(answer);
        },
      },
    };
    // cell/model/DrawingObjects/GlobalCounters.js: Diese Sperre gilt nie.
    const lock: GlobalLock = { Get_GlobalLock: () => false, Set_GlobalLock: () => {} };
    followRelayLock(api, lock, () => {}, {
      asking: () => new KeyboardEvent("keydown", { key: "Delete" }),
      history: () => history,
      onRefuse: (event) => refused.push(event),
    });
    api.CoAuthoringApi.askLock(["1"], () => {});
    answers[0]?.({ error: "Already locked by Ben" });
    expect(refused).toEqual([]);
  });

  it("gives the permission to save back while a change still waits for its lock", () => {
    const seen: boolean[] = [];
    const api = {
      isLongAction: () => false,
      CoAuthoringApi: { askLock: () => {} },
      _onSaveCallback: () => seen.push(api.isLongAction()),
    };
    const flags = { locked: false };
    const lock: GlobalLock = {
      Get_GlobalLock: () => flags.locked,
      Set_GlobalLock: (isLocked) => {
        flags.locked = isLocked;
      },
    };
    followRelayLock(api, lock, () => {}, {
      asking: () => null,
      history: () => undefined,
      onRefuse: () => {},
    });
    api._onSaveCallback();
    api.CoAuthoringApi.askLock();
    lock.Set_GlobalLock(true);
    api._onSaveCallback();
    expect(seen).toEqual([false, true]);
    expect(api.isLongAction()).toBe(false);
  });
});
