import type { CoreEvent, CoreState } from "./core-state";
import type { EngineApiBase, SearchApi, SearchSettings } from "./engine-types";
import { valueIfGranted } from "./lock-answer";
import type { Store } from "./store";

/** What to look for. */
export type SearchQuery = { text: string; matchCase: boolean; wholeWords: boolean };

/** Find and replace (the "Suchen und ersetzen" bar). */
export type SearchCommands = {
  /** Selects the next or previous match and returns how many there are. */
  find: (query: SearchQuery, forward: boolean) => number;
  /** Replaces the selected match and goes to the next; false when there was none. */
  replace: (query: SearchQuery, replacement: string) => boolean;
  replaceAll: (query: SearchQuery, replacement: string) => void;
  /** Takes the marks of the matches away again. */
  end: () => void;
};

/** Find and replace in text, which also tells what came of it (agent.ts). */
export type TextSearchCommands = Omit<SearchCommands, "replaceAll"> & {
  /** Resolves with how many were replaced, once that holds: fewer than found where others hold a lock. */
  replaceAll: (query: SearchQuery, replacement: string) => Promise<number>;
  /** The first sign in the text that can only be searched for ("^#" is any digit); null if there is none. */
  notReplaceable: (replacement: string) => string | null;
};

export const isTextSearch = (search: SearchCommands): search is TextSearchCommands =>
  "notReplaceable" in search;

/**
 * word/api.js and slide/api.js `asc_findText`, `asc_replaceText`, `asc_endFindText` with a
 * common/api/searchSettings.js `CSearchSettings`, filled as web-apps does
 * (documenteditor main controller/Search.js onQuerySearch, onQueryReplace, onQueryReplaceAll).
 * The settings are made in the engine's frame (`newSettings`), so they belong to its realm.
 *
 * The engine tells the selected match with asc_onSetSearchCurrent, but says nothing when there is
 * none; `noMatches` reports that, and that the search has ended. How many it replaced it tells with
 * asc_onReplaceAll, before asc_replaceText returns, so it is in the store then.
 */
export const createSearchCommands = (
  api: SearchApi & Pick<EngineApiBase<never>, "CoAuthoringApi">,
  newSettings: () => SearchSettings,
  store: Pick<Store<CoreState>, "get">,
  dispatch: (event: CoreEvent) => void,
): TextSearchCommands => {
  const noMatches = () => dispatch({ type: "searchCurrent", current: -1, total: 0 });
  const settingsFor = ({ text, matchCase, wholeWords }: SearchQuery) => {
    const settings = newSettings();
    settings.put_Text(text);
    settings.put_MatchCase(matchCase);
    settings.put_WholeWords(wholeWords);
    return settings;
  };
  return {
    find: (query, forward) => {
      const total = query.text ? api.asc_findText(settingsFor(query), forward) : 0;
      if (total === 0) noMatches();
      return total;
    },
    replace: (query, replacement) =>
      query.text ? api.asc_replaceText(settingsFor(query), replacement, false) !== false : false,
    replaceAll: async (query, replacement) => {
      if (!query.text) return 0;
      const replaced = await valueIfGranted(api, () => {
        const isRefused = api.asc_replaceText(settingsFor(query), replacement, true) === false;
        return isRefused ? 0 : store.get().search.replaced;
      });
      return replaced ?? 0;
    },
    notReplaceable: (replacement) => api.asc_GetErrorForReplaceString?.(replacement) ?? null,
    end: () => {
      api.asc_endFindText();
      noMatches();
    },
  };
};
