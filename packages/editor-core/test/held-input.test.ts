import { beforeEach, describe, expect, it } from "vitest";
import type { GlobalLock, TextInput } from "../src/engine-types";
import { holdInput } from "../src/held-input";

/** Eine Engine, die in `log` schreibt, was bei ihr ankommt, und sich sperren lässt wie sdkjs. */
const engineOf = () => {
  const field = document.createElement("textarea");
  document.body.replaceChildren(field);
  const log: string[] = [];
  const ends: (() => void)[] = [];
  const flags = { busy: false, locks: 0, offline: false };
  const api = {
    isViewMode: false,
    isLongAction: () => flags.busy,
    isActionWithRestriction: () => flags.offline,
    getFocusElement: () => field,
    asc_registerCallback: (_name: string, callback: () => void) => {
      ends.push(callback);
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
    getAreaValue: () => field.value,
    setAreaValue: (value) => {
      field.value = value;
    },
    addText: (text) => log.push(`Text ${text}`),
    removeText: (length) => log.push(`Rücktaste ×${length}`),
    onInput: ({ type }) => log.push(type),
  };
  field.addEventListener("keydown", (event) => {
    log.push(`${event.ctrlKey ? "Strg+" : ""}${event.key}`);
    // Wie die Engine: Enter und Kürzel verarbeitet sie selbst, Buchstaben schreibt der Browser.
    if (event.key.length > 1 || (event.ctrlKey && !event.altKey)) event.preventDefault();
    if (event.key === "Enter") lock.Set_GlobalLock(true);
  });
  const win = Object.assign(window, { AscCommon: { g_inputContext: input, CollaborativeEditing: lock } });
  holdInput(win, api as never);
  return {
    log,
    api,
    flags,
    lock,
    input,
    field,
    /** Eine Taste, zu der der Browser `text` ins Feld schreibt, wenn niemand sie verhindert. */
    press: (key: string, text = "", init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      if (field.dispatchEvent(event) && text) {
        field.value += text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return event;
    },
    /** Was eine Bildschirmtastatur ohne Taste ändert. */
    change: (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
    unblock: async () => {
      for (const end of ends) end();
      flags.busy = false;
      await Promise.resolve();
    },
  };
};

describe("holdInput", () => {
  let engine: ReturnType<typeof engineOf>;
  beforeEach(() => {
    engine = engineOf();
  });

  it("leaves the input alone while the engine takes it", () => {
    engine.press("a", "a");
    expect(engine.log).toEqual(["a"]);
    expect(engine.field.value).toBe("a");
  });

  it("hands keys and text over in order once the engine takes them again", async () => {
    engine.flags.busy = true;
    engine.press("a", "a");
    engine.press("Backspace");
    engine.press("b", "", { ctrlKey: true });
    engine.press("c", "c");
    expect(engine.log).toEqual([]);
    await engine.unblock();
    expect(engine.log).toEqual(["a", "Text a", "Backspace", "Strg+b", "c", "Text c"]);
    expect(engine.field.value).toBe("");
  });

  it("stops at a key that locks the engine again, and goes on after it", async () => {
    engine.flags.busy = true;
    engine.press("Enter");
    engine.press("a", "a");
    await engine.unblock();
    expect(engine.log).toEqual(["Enter"]);
    // Was jetzt kommt, stellt sich hinten an.
    engine.press("b", "b");
    engine.lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(engine.log).toEqual(["Enter", "a", "Text a", "b", "Text b"]);
  });

  it("writes what the browser makes of a key, such as AltGr+E", async () => {
    engine.flags.busy = true;
    engine.press("€", "€", { ctrlKey: true, altKey: true });
    await engine.unblock();
    expect(engine.log).toEqual(["Strg+€", "Text €"]);
  });

  it("takes back what a keyboard replaces in text the engine already has", async () => {
    engine.input.Text = "teh";
    engine.field.value = "teh";
    engine.flags.busy = true;
    engine.change("the");
    expect(engine.field.value).toBe("teh");
    await engine.unblock();
    expect(engine.log).toEqual(["Rücktaste ×2", "Text he"]);
  });

  it("holds nothing in a document only shown, and forgets what waited when the engine fails", async () => {
    engine.flags.busy = true;
    engine.press("a", "a");
    engine.api.isViewMode = true;
    engine.press("b");
    expect(engine.log).toEqual(["b"]);
    await engine.unblock();
    engine.api.isViewMode = false;
    await engine.unblock();
    expect(engine.log).toEqual(["b"]);
  });

  it("holds nothing while the connection is lost", () => {
    engine.flags.offline = true;
    engine.flags.locks = 1;
    engine.press("a");
    expect(engine.log).toEqual(["a"]);
  });

  it("does not touch the keys of another field", () => {
    const other = document.createElement("input");
    document.body.append(other);
    engine.flags.busy = true;
    const event = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
    other.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
