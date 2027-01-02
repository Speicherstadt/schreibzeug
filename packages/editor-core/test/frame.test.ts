import { Window as HappyWindow } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  framePath,
  keepFocusOnClick,
  keepFocusOnFrameFocus,
  leaveFocusInUse,
  mountEngineFrame,
} from "../src/frame";
import { createStore } from "../src/store";

describe("framePath", () => {
  it("points four folders below the engine root, where sdkjs expects its host page", () => {
    expect(framePath("word")).toBe("/engine/frame/editor/word/main/index.html");
  });

  it("has a host page for the PDF editor beside the Office editors", () => {
    expect(framePath("pdf")).toBe("/engine/frame/editor/pdf/main/index.html");
  });

  it("accepts an engine path with or without a trailing slash", () => {
    expect(framePath("word", "/assets/engine/")).toBe("/assets/engine/frame/editor/word/main/index.html");
  });
});

describe("mountEngineFrame", () => {
  it("adds an iframe for the engine page", () => {
    const container = document.createElement("div");
    void mountEngineFrame(container, { kind: "word", timeoutMs: 5 }).catch(() => {});
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("/engine/frame/editor/word/main/index.html");
  });

  it("removes the iframe and fails when the engine does not load", async () => {
    const container = document.createElement("div");
    await expect(mountEngineFrame(container, { kind: "word", timeoutMs: 5 })).rejects.toThrow("did not load");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("fails at once when the browser shows its own error page, which belongs to no one", async () => {
    const container = document.createElement("div");
    const mounted = mountEngineFrame(container, { kind: "word" });
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    // Ohne Antwort zeigt der Browser im Frame seine Fehlerseite; jeder Zugriff darauf wirft (HTML, WindowProxy).
    const errorPage = new Proxy(
      {},
      {
        get: () => {
          throw new DOMException("Blocked a frame.", "SecurityError");
        },
      },
    );
    Object.defineProperty(frame, "contentWindow", { value: errorPage });
    frame.dispatchEvent(new Event("load"));
    await expect(Promise.race([mounted, Promise.resolve().then(() => "hängt")])).rejects.toThrow("missing");
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("keepFocusOnClick", () => {
  const fakeFrame = (focused: boolean, active: "body" | "input", leaveTouch = false) => {
    const target = new EventTarget();
    const body = {};
    let focusCalls = 0;
    const input = {
      focus: () => {
        focusCalls += 1;
      },
    };
    const win = {
      addEventListener: target.addEventListener.bind(target),
      document: { hasFocus: () => focused, body, activeElement: active === "body" ? body : input },
    };
    keepFocusOnClick(win as never, () => input as never, leaveTouch);
    return {
      press: (pointerType = "mouse") =>
        target.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerType })),
      release: (button = 0) => target.dispatchEvent(Object.assign(new Event("pointerup"), { button })),
      focusCalls: () => focusCalls,
    };
  };

  it("focuses the engine's input when a press lands in the frame while focus is elsewhere", () => {
    const frame = fakeFrame(false, "input");
    frame.press();
    expect(frame.focusCalls()).toBe(1);
  });

  it("focuses the input when the frame has focus but nothing in it holds the keys", () => {
    const frame = fakeFrame(true, "body");
    frame.press();
    expect(frame.focusCalls()).toBe(1);
  });

  it("gives the keys to the window, not to the input, for a press on the slide show", () => {
    const element = document.createElement("div");
    element.id = "presentation-preview";
    const canvas = element.appendChild(document.createElement("canvas"));
    document.body.append(element);
    const calls: string[] = [];
    const win = {
      addEventListener: window.addEventListener.bind(window),
      focus: () => calls.push("window"),
      document,
    };
    keepFocusOnClick(win as never, () => ({ focus: () => calls.push("input") }) as never);
    canvas.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(calls).toEqual(["window"]);
    element.remove();
  });

  it("checks again on release, where the engine left the keys with the page", () => {
    const frame = fakeFrame(true, "body");
    frame.release();
    expect(frame.focusCalls()).toBe(1);
    frame.release(2);
    expect(frame.focusCalls()).toBe(1);
  });

  it("lässt beim Loslassen den Fokus bei der Seite, die ihn seit dem Drücken genommen hat", () => {
    // Ein Klick auf den Filterknopf öffnet beim Drücken den Dialog der Seite, der den Fokus nimmt (#214).
    const frame = fakeFrame(false, "body");
    frame.release();
    expect(frame.focusCalls()).toBe(0);
  });

  it("leaves a finger to the engine in its mobile mode, which opens the keyboard itself", () => {
    const frame = fakeFrame(false, "body", true);
    frame.press("touch");
    expect(frame.focusCalls()).toBe(0);
    frame.press("mouse");
    expect(frame.focusCalls()).toBe(1);
  });

  it("leaves focus alone when the engine already has it", () => {
    const frame = fakeFrame(true, "input");
    frame.press();
    frame.release();
    expect(frame.focusCalls()).toBe(0);
  });
});

describe("keepFocusOnFrameFocus", () => {
  /**
   * Ein eigenes Fenster wie das des Frames; `seen` hört wie sdkjs am Dokument mit (common/text_input2.js,
   * InitBrowserInputContext), in der Capture-Phase.
   */
  const frame = () => {
    const win = new HappyWindow() as unknown as Window;
    const input = win.document.createElement("input");
    win.document.body.append(input);
    const seen: string[] = [];
    win.document.addEventListener(
      "focus",
      (event) => seen.push(event.target === win.document ? "document" : (event.target as Element).tagName),
      true,
    );
    keepFocusOnFrameFocus(win);
    return { win, input, seen };
  };

  it("lässt den Fokus auf dem Dokument des Frames nicht bis zu sdkjs durch", () => {
    const { win, seen } = frame();
    win.document.dispatchEvent(new FocusEvent("focus"));
    expect(seen).toEqual([]);
  });

  it("lässt den Fokus auf einem Element im Frame durch", () => {
    const { input, seen } = frame();
    input.dispatchEvent(new FocusEvent("focus"));
    expect(seen).toEqual(["INPUT"]);
  });
});

describe("leaveFocusInUse", () => {
  it("lässt den Fokus im Frame ruhen, solange über ihm ein modaler Dialog offen ist", () => {
    const win = new HappyWindow() as unknown as Window & typeof globalThis;
    const input = win.document.createElement("input");
    win.document.body.append(input);
    let isOpen = true;
    // happy-dom kennt `:modal` nicht.
    const querySelector = (selector: string) =>
      isOpen && selector === "dialog:modal" ? document.createElement("dialog") : null;
    leaveFocusInUse(win, { querySelector } as Document, () => false);
    input.focus();
    expect(win.document.activeElement).not.toBe(input);
    isOpen = false;
    input.focus({ preventScroll: true });
    expect(win.document.activeElement).toBe(input);
  });

  it("lässt ihn beim Laden auch in einem Feld, einem Menü und auf der Wirtsseite, danach nicht mehr", () => {
    const win = new HappyWindow() as unknown as Window & typeof globalThis;
    const input = win.document.createElement("input");
    win.document.body.append(input);
    const isFocused = () => {
      input.blur();
      input.focus();
      return win.document.activeElement === input;
    };
    const top = {} as Window;
    const state = { isLoading: true, used: "", hasFocus: true, parent: null as Window | null };
    const defaultView = {} as Window & typeof globalThis;
    Object.defineProperty(defaultView, "parent", { get: () => state.parent ?? defaultView });
    const page = {
      querySelector: (selector: string) =>
        state.used && selector.includes(state.used) ? document.body : null,
      hasFocus: () => state.hasFocus,
      defaultView,
    } as unknown as Document;
    leaveFocusInUse(win, page, () => state.isLoading);
    expect(isFocused()).toBe(true);
    for (const used of ["input", '[role="menu"]']) {
      Object.assign(state, { used, isLoading: true });
      expect(isFocused(), used).toBe(false);
      state.isLoading = false;
      expect(isFocused(), used).toBe(true);
    }
    // Ohne Einbettung ist nur ein anderes Fenster vorn.
    Object.assign(state, { used: "", isLoading: true, hasFocus: false });
    expect(isFocused()).toBe(true);
    state.parent = top;
    expect(isFocused()).toBe(false);
    state.isLoading = false;
    expect(isFocused()).toBe(true);
  });

  it("reicht die Optionen von focus() weiter", () => {
    const calls: unknown[] = [];
    const prototype = { focus: (options?: FocusOptions) => calls.push(options) } as unknown as HTMLElement;
    leaveFocusInUse(
      { HTMLElement: { prototype } },
      { querySelector: () => null } as unknown as Document,
      () => false,
    );
    prototype.focus({ preventScroll: true });
    expect(calls).toEqual([{ preventScroll: true }]);
  });
});

describe("createStore", () => {
  it("does not notify when the state stays the same", () => {
    const store = createStore({ n: 1 });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.set((state) => state);
    store.set((state) => ({ n: state.n + 1 }));
    expect(calls).toBe(1);
    expect(store.get().n).toBe(2);
  });
});
