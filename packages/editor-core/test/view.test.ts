import { describe, expect, it } from "vitest";
import {
  clampZoom,
  clipboardOf,
  createListeners,
  createViewCommands,
  toContextMenuRequest,
} from "../src/view";
import { createFakeEngine } from "./fake-engine";

const setup = () => {
  const engine = createFakeEngine();
  const api = new engine.window.Asc.asc_docs_api({});
  const { calls } = engine.api();
  return {
    commands: createViewCommands(api, {
      focus: () => calls.push(["focus"]),
      navigator: {},
      AscCommon: {},
    }),
    calls,
  };
};

describe("view commands", () => {
  it("copies and cuts through the engine and reports when the browser refused", () => {
    const { commands, calls } = setup();
    expect(commands.clipboard("copy")).toBe(true);
    expect(commands.clipboard("cut")).toBe(true);
    expect(commands.clipboard("paste")).toBe(false);
    // Ohne Fokus im Frame lehnt der Browser das Schreiben ab.
    expect(calls.slice(-6).map(([name]) => name)).toEqual([
      "focus",
      "Copy",
      "focus",
      "Cut",
      "focus",
      "Paste",
    ]);
  });

  it.each([
    { browser: "does not know the permission", query: () => Promise.reject(new TypeError()), during: true },
    {
      browser: "knows neither the permission nor ClipboardItem",
      query: () => Promise.reject(new TypeError()),
      item: {},
      during: false,
    },
    {
      browser: "denies it",
      query: () => Promise.resolve({ state: "denied" } as PermissionStatus),
      during: false,
    },
  ])(
    "copies with navigator.clipboard unless refused: the browser $browser",
    async ({ query, item = { ClipboardItem: class {} }, during }) => {
      const g_clipboardBase = { canUseNewCopy: false };
      const seen: boolean[] = [];
      const copy = () => seen.push(g_clipboardBase.canUseNewCopy) > 0;
      const clipboard = clipboardOf(
        { ...item, focus: () => {}, navigator: { permissions: { query } }, AscCommon: { g_clipboardBase } },
        { copy, cut: copy, paste: copy },
        { asc_SelectionCut: () => {} },
      );
      await Promise.resolve();
      clipboard("copy");
      expect(seen).toEqual([during]);
      expect(g_clipboardBase.canUseNewCopy, "Strg+C behält den Weg der Engine").toBe(false);
    },
  );

  it("hides the engine's own last copy from paste, and only from it", () => {
    const copied = [{ type: 4, data: "älter" }];
    const g_clipboardBase = { canUseNewCopy: false, LastCopyBinary: copied as unknown };
    const seen: unknown[] = [];
    const look = () => {
      seen.push(g_clipboardBase.LastCopyBinary);
      return false;
    };
    const clipboard = clipboardOf(
      { focus: () => {}, navigator: {}, AscCommon: { g_clipboardBase } },
      { copy: look, cut: look, paste: look },
      { asc_SelectionCut: () => {} },
    );
    expect(clipboard("paste")).toBe(false);
    clipboard("copy");
    expect(seen).toEqual([null, copied]);
    expect(g_clipboardBase.LastCopyBinary).toBe(copied);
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
