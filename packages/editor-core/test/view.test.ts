import { describe, expect, it } from "vitest";
import {
  clampZoom,
  createListeners,
  createViewCommands,
  onContextMenuKey,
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

describe("onContextMenuKey", () => {
  /** Drückt die Taste und sagt, ob das Menü aufging und ob die Engine sie noch bekam. */
  const press = (init: Partial<KeyboardEvent>) => {
    const done: string[] = [];
    const win = {
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) =>
        listener({
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          preventDefault: () => done.push("not the browser"),
          stopPropagation: () => done.push("not the engine"),
          ...init,
        } as KeyboardEvent),
    };
    onContextMenuKey(win as never, () => done.push("open"), ["name-box"]);
    return done;
  };

  it("opens the menu with Umschalt+F10 and the menu key, instead of the engine and the browser", () => {
    const opened = ["not the browser", "not the engine", "open"];
    expect(press({ key: "F10", shiftKey: true })).toEqual(opened);
    expect(press({ key: "ContextMenu" })).toEqual(opened);
  });

  it("leaves other keys alone, and the text fields that are not the document", () => {
    for (const init of [
      { key: "F10" },
      { key: "ContextMenu", shiftKey: true },
      { key: "F10", shiftKey: true, ctrlKey: true },
      { key: "a" },
      { key: "F10", shiftKey: true, target: { id: "name-box" } as unknown as EventTarget },
    ])
      expect(press(init)).toEqual([]);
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
