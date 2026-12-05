import { describe, expect, it } from "vitest";
import {
  clampZoom,
  createListeners,
  createViewCommands,
  engineOwnsInSheet,
  shortcutOf,
  toContextMenuRequest,
} from "../src/view";
import { createFakeEngine } from "./fake-engine";

const setup = () => {
  const engine = createFakeEngine();
  const api = new engine.window.Asc.asc_docs_api({});
  return { commands: createViewCommands(api), calls: engine.api().calls };
};

describe("view commands", () => {
  it("copies and cuts through the engine and reports when the browser refused", () => {
    const { commands, calls } = setup();
    expect(commands.clipboard("copy")).toBe(true);
    expect(commands.clipboard("cut")).toBe(true);
    expect(commands.clipboard("paste")).toBe(false);
    expect(calls.slice(-3).map(([name]) => name)).toEqual(["Copy", "Cut", "Paste"]);
  });

  it("zooms within the range the menus offer", () => {
    const { commands, calls } = setup();
    commands.setZoom(1000);
    expect(calls.at(-1)).toEqual(["zoom", 500]);
    commands.setZoom(3);
    expect(calls.at(-1)).toEqual(["zoom", 25]);
    expect(clampZoom(99.6)).toBe(100);
  });

  it("takes a number that is none for 100 %", () => {
    expect(clampZoom(Number.NaN)).toBe(100);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(100);
  });
});

describe("engineOwnsInSheet", () => {
  it("leaves Strg+0, Strg+- and the Shift forms to the spreadsheet's engine", () => {
    expect(engineOwnsInSheet("zoomReset", false)).toBe(true);
    expect(engineOwnsInSheet("zoomOut", false)).toBe(true);
    expect(engineOwnsInSheet("zoomOut", true)).toBe(true);
    expect(engineOwnsInSheet("zoomIn", true)).toBe(true);
  });

  it("keeps Strg+Umschalt+0, which the sheet binds only with Cmd", () => {
    expect(engineOwnsInSheet("zoomReset", true)).toBe(false);
  });

  it("keeps Strg+= and every other shortcut", () => {
    expect(engineOwnsInSheet("zoomIn", false)).toBe(false);
    expect(engineOwnsInSheet("find", false)).toBe(false);
    expect(engineOwnsInSheet("save", true)).toBe(false);
  });
});

describe("toContextMenuRequest", () => {
  const data = (type: number) => ({ get_Type: () => type, get_X: () => 30, get_Y: () => 40 });

  it("places the menu in frame coordinates, from the point in the engine's view", () => {
    const view = { getBoundingClientRect: () => ({ left: 100, top: 20 }) };
    expect(toContextMenuRequest(data(0), view, { headerFooter: 1 })).toEqual({ x: 130, y: 60, area: "body" });
  });

  it("tells a click in a header or footer apart", () => {
    expect(toContextMenuRequest(data(1), null, { headerFooter: 1 }).area).toBe("headerFooter");
    expect(toContextMenuRequest(data(1), null, { thumbnails: 1 }).area).toBe("thumbnails");
  });
});

describe("createListeners", () => {
  it("calls every listener until it unsubscribes", () => {
    const listeners = createListeners<number>();
    const seen: number[] = [];
    const stop = listeners.add((value) => seen.push(value));
    listeners.emit(1);
    stop();
    listeners.emit(2);
    expect(seen).toEqual([1]);
  });
});

describe("shortcutOf", () => {
  const press = (key: string, extra: Partial<Parameters<typeof shortcutOf>[0]> = {}) =>
    shortcutOf({ key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...extra });

  it("zooms with Strg +, Strg - and Strg 0, with or without shift for the plus", () => {
    expect(press("=")).toBe("zoomIn");
    expect(press("+", { shiftKey: true })).toBe("zoomIn");
    expect(press("-")).toBe("zoomOut");
    expect(press("0")).toBe("zoomReset");
  });

  it("zooms by the character, so the keys of a German layout work and ß and ´ do not", () => {
    expect(press("+", { code: "BracketRight" })).toBe("zoomIn");
    expect(press("-", { code: "Slash" })).toBe("zoomOut");
    expect(press("ß", { code: "Minus" })).toBeNull();
    expect(press("Dead", { code: "Equal" })).toBeNull();
    expect(press("=", { code: "Equal" })).toBe("zoomIn");
  });

  it("zooms by the place of the number pad and the zero", () => {
    expect(press("x", { code: "NumpadAdd" })).toBe("zoomIn");
    expect(press("x", { code: "Numpad0" })).toBe("zoomReset");
    expect(press("=", { code: "Digit0", shiftKey: true })).toBe("zoomReset");
  });

  it("leaves Strg+Num- to the engine (en dash in documents, own zoom in sheets), by place and by character", () => {
    expect(press("-", { code: "NumpadSubtract" })).toBeNull();
    expect(press("x", { code: "NumpadSubtract" })).toBeNull();
    expect(press("-", { code: "NumpadSubtract", ctrlKey: false, metaKey: true })).toBeNull();
  });

  it("zooms out with Strg+Num- where the caller says the engine has no key for it", () => {
    const zoom = (extra: Partial<Parameters<typeof shortcutOf>[0]>) =>
      shortcutOf(
        {
          key: "-",
          code: "NumpadSubtract",
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          ...extra,
        },
        true,
      );
    expect(zoom({})).toBe("zoomOut");
    expect(zoom({ shiftKey: true })).toBe("zoomOut");
    expect(zoom({ ctrlKey: false })).toBeNull();
  });

  it("does not take a shifted = or 0 without a known place for a zoom key", () => {
    expect(press("=", { shiftKey: true })).toBeNull();
    expect(press("0", { shiftKey: true })).toBeNull();
  });

  it("leaves Strg+Umschalt+- to the engine (Word's protected hyphen) on every layout, with Cmd too", () => {
    for (const extra of [{ ctrlKey: true }, { ctrlKey: false, metaKey: true }]) {
      expect(press("_", { code: "Minus", shiftKey: true, ...extra })).toBeNull();
      expect(press("-", { code: "Minus", shiftKey: true, ...extra })).toBeNull();
      expect(press("_", { code: "Slash", shiftKey: true, ...extra })).toBeNull();
      expect(press("-", { code: "NumpadSubtract", shiftKey: true, ...extra })).toBeNull();
    }
  });

  it("counts Cmd as Strg and leaves the keys alone without it or with Alt", () => {
    expect(press("0", { ctrlKey: false, metaKey: true })).toBe("zoomReset");
    expect(press("0", { ctrlKey: false })).toBeNull();
    expect(press("0", { altKey: true })).toBeNull();
  });

  it("still finds the other shortcuts and refuses them with shift", () => {
    expect(press("f")).toBe("find");
    expect(press("f", { shiftKey: true })).toBeNull();
  });
});
