import { describe, expect, it } from "vitest";
import {
  clampZoom,
  clipboardOf,
  createListeners,
  createViewCommands,
  onContextMenuKey,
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

  describe("pasting when the browser refuses", () => {
    const COPIED = [
      { type: 1, data: "älter" },
      { type: 4, data: "docData" },
    ];
    /** `Button_Paste`, so weit es hier zählt: Es fügt die eigene letzte Kopie ein und antwortet mit false. */
    const refusing = (
      LastCopyBinary: { type: number; data: unknown }[] | null,
      canTakeText?: () => boolean,
    ) => {
      const g_clipboardBase = { canUseNewCopy: false, LastCopyBinary };
      const pasted: unknown[] = [];
      const paste = () => {
        if (g_clipboardBase.LastCopyBinary) pasted.push(g_clipboardBase.LastCopyBinary);
        return false;
      };
      const clipboard = clipboardOf(
        { focus: () => {}, navigator: {}, AscCommon: { g_clipboardBase } },
        { copy: paste, cut: paste, paste },
        { asc_SelectionCut: () => {} },
        canTakeText,
      );
      return { clipboard, pasted, g_clipboardBase };
    };

    it("hides the engine's own last copy, and keeps it", () => {
      const { clipboard, pasted, g_clipboardBase } = refusing(COPIED);
      expect(clipboard("paste")).toBe(false);
      expect(pasted).toEqual([]);
      expect(g_clipboardBase.LastCopyBinary).toBe(COPIED);
    });

    it("pastes that copy when asked to, which counts as accepted", () => {
      const { clipboard, pasted } = refusing(COPIED);
      expect(clipboard("paste", { ownCopy: true })).toBe(true);
      expect(pasted).toEqual([COPIED]);
    });

    it.each([
      { copy: [{ type: 1, data: "Anna" }], what: "text from a form field or an open cell" },
      {
        copy: [
          { type: 1, data: null },
          { type: 2, data: "<img>" },
          { type: 4, data: "docData" },
        ],
        what: "a picture",
      },
    ])("counts $what as pasted", ({ copy }) => {
      expect(refusing(copy).clipboard("paste", { ownCopy: true })).toBe(true);
    });

    it.each([
      { copy: [{ type: 1, data: "Anna" }], from: "a page or a form field" },
      {
        copy: [
          { type: 1, data: "Anna" },
          { type: 2, data: "<p>" },
          { type: 4, data: "pdfData" },
        ],
        from: "a text box",
      },
    ])("says that the browser refused when text from $from of a PDF has no place to go", ({ copy }) => {
      expect(refusing(copy, () => false).clipboard("paste", { ownCopy: true })).toBe(false);
    });

    it.each([
      { copy: null, when: "nothing was copied yet" },
      { copy: [1, 2, 4].map((type) => ({ type, data: null })), when: "nothing was marked in a text" },
      {
        copy: [
          { type: 1, data: "" },
          { type: 2, data: "<div></div>" },
        ],
        when: "nothing was marked in a PDF",
      },
      {
        copy: [
          { type: 1, data: "" },
          { type: 2, data: "" },
          { type: 4, data: "pptData" },
        ],
        when: "nothing was marked on a slide",
      },
      { copy: [{ type: 32, data: new Uint8Array([137]) }], when: "nothing was marked in a shape on a sheet" },
      {
        copy: [
          { type: 2, data: "<img>" },
          { type: 4, data: "pdfData" },
        ],
        when: "a page of a PDF was copied, which goes nowhere",
      },
    ])("still says that the browser refused when $when", ({ copy }) => {
      expect(refusing(copy).clipboard("paste", { ownCopy: true })).toBe(false);
    });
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
  const press = (init: Partial<KeyboardEvent>, isWaiting = false) => {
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
    onContextMenuKey(
      win as never,
      () => done.push("open"),
      ["name-box"],
      () => isWaiting,
    );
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

  it("leaves the key to what holds input back while typed text still waits", () => {
    expect(press({ key: "F10", shiftKey: true }, true)).toEqual([]);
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
