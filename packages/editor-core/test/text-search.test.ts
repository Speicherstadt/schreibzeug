import { describe, expect, it, vi } from "vitest";
import { runAgentCommand } from "../src/agent";
import { holdCommands } from "../src/held-commands";
import { createSearchCommands } from "../src/search";
import { createTextSearchCommands, isTextSearch } from "../src/text-search";

const query = { text: "Alt", matchCase: true, wholeWords: false };
const settings = () => ({ put_Text: () => {}, put_MatchCase: () => {}, put_WholeWords: () => {} });

/**
 * Ersetzt wie ReplaceSearchElement jeden Treffer mit `SearchEngine.Replace`; `false` heißt Platzhalter,
 * „Absatzende“ ein Treffer, den die Engine als ersetzt meldet, ohne dass sich etwas ändert.
 */
const createApi = (matches: (boolean | "Absatzende")[]) => {
  /** word/Editor/History.js: Jede Änderung steht als Eintrag im laufenden Punkt. */
  const point = { Items: [] as unknown[] };
  const SearchEngine = {
    Replace: (index: unknown) => {
      const match = matches[index as number] ?? false;
      if (match === true) point.Items.push({});
      return Boolean(match);
    },
  };
  return {
    asc_findText: () => matches.length,
    asc_replaceText: () => {
      for (const index of matches.keys()) SearchEngine.Replace(index);
      return undefined;
    },
    asc_endFindText: () => {},
    asc_GetErrorForReplaceString: (text: string) => (text.includes("^#") ? "^#" : null),
    CoAuthoringApi: { askLock: () => {} },
    isLongAction: () => false,
    WordControl: {
      m_oLogicDocument: {
        SearchEngine,
        Search: () => ({ Count: matches.length }),
        History: { Points: [point], Index: 0 },
      },
    },
  };
};

describe("search in a text document", () => {
  it("counts what the engine replaced, not what it left in a placeholder", async () => {
    const api = createApi([true, false, true]);
    const { SearchEngine } = api.WordControl.m_oLogicDocument;
    const before = SearchEngine.Replace;
    const search = createTextSearchCommands(api, settings, () => {});
    expect(await search.replaceCounted(query, "Neu")).toBe(2);
    expect(SearchEngine.Replace).toBe(before);
  });

  it("does not count a match the engine reports as replaced but leaves as it was", async () => {
    const api = createApi([true, "Absatzende"]);
    const search = createTextSearchCommands(api, settings, () => {});
    expect(await search.replaceCounted(query, "")).toBe(1);
  });

  it("lets an assistant's job try again while typed text waits, and does not search for it later", async () => {
    const api = createApi([true]);
    const held = { isWaiting: true, later: [] as (() => void)[] };
    holdCommands(
      api,
      () => held.isWaiting,
      (run) => held.later.push(run),
    );
    const search = createTextSearchCommands(api, settings, () => {});
    const replaceText = () =>
      runAgentCommand({ runBuilder: async () => undefined, search }, "word", {
        type: "replaceText",
        search: "Alt",
        replace: "Neu",
        matchCase: true,
      });
    expect(await replaceText()).toMatchObject({ ok: false, text: expect.stringContaining("neuer Versuch") });
    // Eine nachgeholte Suche versetzte den Cursor der Person.
    expect(held.later).toEqual([]);
    held.isWaiting = false;
    expect(await replaceText()).toMatchObject({ ok: true, text: "1-mal ersetzt." });
  });

  it("leaves the person's cursor alone when an assistant replaces", async () => {
    const api = createApi([true]);
    const find = vi.spyOn(api, "asc_findText");
    const search = createTextSearchCommands(api, settings, () => {});
    const command = { type: "replaceText", search: "Alt", replace: "Neu", matchCase: true } as const;
    expect(await runAgentCommand({ runBuilder: async () => undefined, search }, "word", command)).toEqual({
      ok: true,
      text: "1-mal ersetzt.",
    });
    // Sie wählt den Treffer aus, und was die Person weitertippt, überschriebe den neuen Text.
    expect(find).not.toHaveBeenCalled();
  });

  it("names the sign the engine can only search for", () => {
    const search = createTextSearchCommands(createApi([]), settings, () => {});
    expect(search.notReplaceable("a^#b")).toBe("^#");
    expect(search.notReplaceable("ab")).toBeNull();
  });

  it("is told apart from the search of the other editors", () => {
    expect(isTextSearch(createTextSearchCommands(createApi([]), settings, () => {}))).toBe(true);
    expect(isTextSearch(createSearchCommands(createApi([]), settings, () => {}))).toBe(false);
  });
});
