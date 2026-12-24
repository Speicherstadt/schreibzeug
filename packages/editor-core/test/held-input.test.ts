import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type GlobalLock, holdInput, type TextInput } from "../src/held-input";

const textOf = (codes: number[]) => String.fromCodePoint(...codes);

/**
 * Eine Engine, die in `log` schreibt, was bei ihr ankommt, und sich sperrt wie sdkjs: Enter fragt das
 * Relay und leert ihr Eingabefeld samt Fokus (common/text_input2.js clear).
 */
const engineOf = (field: HTMLElement = document.createElement("textarea")) => {
  field.tabIndex = 0;
  document.body.replaceChildren(field);
  field.focus();
  const log: string[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const flags = { busy: false, locks: 0, offline: false, missingFonts: "" };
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
    onInput: ({ type }) => log.push(type),
  };
  const api = {
    isViewMode: false,
    isLongAction: () => flags.busy,
    isActionWithRestriction: () => flags.offline,
    getFocusElement: () => field,
    asc_enterText: (codes: number[]) => log.push(`Text ${textOf(codes)}`),
    Copy: () => Boolean(log.push("Kopieren")),
    Cut: () => Boolean(log.push("Ausschneiden")),
    asc_registerCallback: (name: string, callback: () => void) => {
      listeners[name] = [...(listeners[name] ?? []), callback];
    },
    CoAuthoringApi: { askLock: () => {} },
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
    checkTextLight: (codes: number[]) => [...textOf(codes)].some((char) => flags.missingFonts.includes(char)),
    loadFonts: () => {
      log.push("Schriften laden");
      flags.busy = true;
    },
  };
  Object.assign(window, {
    AscCommon: { g_inputContext: input, CollaborativeEditing: lock },
    AscFonts: { FontPickerByCharacter: fonts },
  });
  holdInput(window as unknown as Parameters<typeof holdInput>[0], api);
  return {
    log,
    api,
    flags,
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
    /** Was eine Bildschirmtastatur ohne Taste ändert. */
    change: (value: string) => {
      area.set(value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
  };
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
    engine.press("c", "", { ctrlKey: true });
    engine.press("x", "", { metaKey: true });
    await engine.answer();
    expect(engine.log).toEqual(["Strg+c", "a", "Text a", "Kopieren", "Ausschneiden"]);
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
});
