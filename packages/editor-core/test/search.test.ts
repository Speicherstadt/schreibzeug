import { describe, expect, it, vi } from "vitest";
import { initialCoreState, reduceCore } from "../src/core-state";
import { stateEvents } from "../src/events";
import { createPdfFindCommands, createSearchCommands } from "../src/search";
import { shortcutOf } from "../src/view";
import { createFakeEngine } from "./fake-engine";

const setup = () => {
  const engine = createFakeEngine();
  const api = new engine.window.Asc.asc_docs_api({});
  const reports: string[] = [];
  return {
    search: createSearchCommands(
      api,
      () => new engine.window.AscCommon.CSearchSettings(),
      () => reports.push("none"),
    ),
    calls: engine.api().calls,
    reports,
  };
};

const query = { text: "Schreibzeug", matchCase: true, wholeWords: false };

describe("search commands", () => {
  it("finds forward and back with the settings web-apps fills", () => {
    const { search, calls } = setup();
    expect(search.find(query, true)).toBe(3);
    expect(calls.at(-1)).toEqual([
      "asc_findText",
      { text: "Schreibzeug", matchCase: true, wholeWords: false },
      true,
    ]);
    search.find(query, false);
    expect(calls.at(-1)?.[2]).toBe(false);
  });

  it("does not ask the engine about an empty text, and says there is nothing", () => {
    const { search, calls, reports } = setup();
    expect(search.find({ ...query, text: "" }, true)).toBe(0);
    expect(search.replace({ ...query, text: "" }, "x")).toBe(false);
    expect(calls.some(([name]) => name === "asc_findText" || name === "asc_replaceText")).toBe(false);
    expect(reports).toEqual(["none"]);
  });

  it("replaces one or all", () => {
    const { search, calls } = setup();
    expect(search.replace(query, "Ordner")).toBe(true);
    expect(calls.at(-1)?.slice(2)).toEqual(["Ordner", false]);
    search.replaceAll(query, "Ordner");
    expect(calls.at(-1)?.slice(2)).toEqual(["Ordner", true]);
    search.end();
    expect(calls.at(-1)).toEqual(["asc_endFindText"]);
  });
});

describe("search state", () => {
  const constants = {
    align_Right: 0,
    align_Left: 1,
    align_Center: 2,
    align_Justify: 3,
    vertalign_Baseline: 0,
    vertalign_SubScript: 1,
    vertalign_SuperScript: 2,
  };
  const events = stateEvents(constants, 20);

  it("follows the selected match and the count, and how many were replaced", () => {
    const found = events.asc_onSetSearchCurrent?.(1, 4);
    expect(found).toEqual({ type: "searchCurrent", current: 1, total: 4 });
    const state = reduceCore(initialCoreState, found as never);
    expect(state.search).toEqual({ current: 1, total: 4, replaced: null });
    const replaced = reduceCore(state, events.asc_onReplaceAll?.(4, 4) as never);
    expect(replaced.search).toEqual({ current: -1, total: 0, replaced: 4 });
  });
});

describe("shortcutOf", () => {
  const key = (
    k: string,
    extra: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {},
  ) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...extra,
  });

  it("knows Strg+F and Strg+H, also with Cmd", () => {
    expect(shortcutOf(key("f", { ctrlKey: true }))).toBe("find");
    expect(shortcutOf(key("H", { metaKey: true }))).toBe("replace");
    expect(shortcutOf(key("s", { ctrlKey: true }))).toBe("save");
    expect(shortcutOf(key("f"))).toBeNull();
    expect(shortcutOf(key("f", { ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it("knows F6 and Umschalt+F6, the way out of the document", () => {
    expect(shortcutOf(key("F6"))).toBe("nextRegion");
    expect(shortcutOf(key("F6", { shiftKey: true }))).toBe("previousRegion");
    expect(shortcutOf(key("F6", { ctrlKey: true }))).toBeNull();
    expect(shortcutOf(key("F6", { altKey: true }))).toBeNull();
  });
});

describe("finding in a PDF", () => {
  /** pdf/api.js: counts the matches; selects one only when it is on or after the page in view. */
  const setupPdf = (total: number, selects: boolean) => {
    const engine = createFakeEngine();
    const selected: { current: number | null } = { current: 7 };
    const renderer: { fullTextMessageCallback: (() => void) | null; CurrentSearchNavi: object | null } = {
      fullTextMessageCallback: null,
      CurrentSearchNavi: null,
    };
    const api = {
      getDocumentRenderer: () => renderer,
      asc_findText: vi.fn(() => {
        if (total > 0 && selects) selected.current = 0;
        return total;
      }),
      asc_endFindText: vi.fn(),
      asc_selectSearchingResults: vi.fn(),
      asc_SelectSearchElement: vi.fn((id: number) => {
        selected.current = id;
      }),
    };
    const search = createPdfFindCommands(
      api,
      () => new engine.window.AscCommon.CSearchSettings(),
      () => {
        selected.current = null;
      },
      () => selected.current !== null,
    );
    return { api, renderer, search, selected };
  };

  it("leaves the match the engine selected", () => {
    const { api, search, selected } = setupPdf(2, true);
    expect(search.find(query, true)).toBe(2);
    expect(selected.current).toBe(0);
    expect(api.asc_SelectSearchElement).not.toHaveBeenCalled();
  });

  it("goes on from the first match when every match is before the page in view", () => {
    const { search, selected } = setupPdf(2, false);
    expect(search.find(query, true)).toBe(2);
    expect(selected.current).toBe(0);
  });

  it("marks the matches while it searches, and takes the marks away at the end", () => {
    const { api, search } = setupPdf(2, true);
    search.find(query, true);
    expect(api.asc_selectSearchingResults).toHaveBeenLastCalledWith(true);
    search.end();
    expect(api.asc_selectSearchingResults).toHaveBeenLastCalledWith(false);
  });

  it("selects nothing without a match, and forgets the one before", () => {
    const { api, search, selected } = setupPdf(0, true);
    expect(search.find(query, true)).toBe(0);
    expect(selected.current).toBeNull();
    expect(api.asc_SelectSearchElement).not.toHaveBeenCalled();
  });

  /** pdf/src/viewer.js findText while the text is still read: counts nothing yet and leaves a callback. */
  const stillReading = ({ api, renderer }: ReturnType<typeof setupPdf>) =>
    api.asc_findText.mockImplementationOnce(() => {
      renderer.fullTextMessageCallback = () => {};
      return 0;
    });

  it("goes to the first match too when the text was still being read", () => {
    const pdf = setupPdf(2, false);
    stillReading(pdf);
    expect(pdf.search.find(query, true)).toBe(0);
    expect(pdf.selected.current).toBeNull();
    pdf.renderer.fullTextMessageCallback?.();
    expect(pdf.selected.current).toBe(0);
  });

  it("forgets a search that still waits for the text when it ends", () => {
    const pdf = setupPdf(2, true);
    stillReading(pdf);
    pdf.search.find(query, true);
    pdf.search.end();
    expect(pdf.renderer.fullTextMessageCallback).toBeNull();
  });

  it("forgets the mark of the match before", () => {
    const { renderer, search } = setupPdf(0, true);
    renderer.CurrentSearchNavi = {};
    search.find(query, true);
    expect(renderer.CurrentSearchNavi).toBeNull();
  });
});
