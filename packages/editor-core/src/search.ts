import type { FindApi, SearchApi, SearchSettings } from "./engine-types";
import type { PdfRenderer } from "./pdf-renderer-types";

/** What to look for. */
export type SearchQuery = { text: string; matchCase: boolean; wholeWords: boolean };

/** Finding text, all a PDF offers. */
export type FindCommands = {
  /** Selects the next or previous match and returns how many there are. */
  find: (query: SearchQuery, forward: boolean) => number;
  /** Takes the marks of the matches away again. */
  end: () => void;
};

/** Find and replace (the "Suchen und ersetzen" bar). */
export type SearchCommands = FindCommands & {
  /** Replaces the selected match and goes to the next; false when there was none. */
  replace: (query: SearchQuery, replacement: string) => boolean;
  replaceAll: (query: SearchQuery, replacement: string) => void;
};

export const settingsMaker =
  (newSettings: () => SearchSettings) =>
  ({ text, matchCase, wholeWords }: SearchQuery): SearchSettings => {
    const settings = newSettings();
    settings.put_Text(text);
    settings.put_MatchCase(matchCase);
    settings.put_WholeWords(wholeWords);
    return settings;
  };

const createFindCommands = (
  api: FindApi,
  newSettings: () => SearchSettings,
  noMatches: () => void,
): FindCommands => {
  const settingsFor = settingsMaker(newSettings);
  return {
    find: (query, forward) => {
      const total = query.text ? api.asc_findText(settingsFor(query), forward) : 0;
      if (total === 0) noMatches();
      return total;
    },
    end: () => {
      api.asc_endFindText();
      noMatches();
    },
  };
};

/**
 * word/api.js and slide/api.js `asc_findText`, `asc_replaceText`, `asc_endFindText` with a
 * common/api/searchSettings.js `CSearchSettings`, filled as web-apps does
 * (documenteditor main controller/Search.js onQuerySearch, onQueryReplace, onQueryReplaceAll).
 * The settings are made in the engine's frame (`newSettings`), so they belong to its realm.
 *
 * The engine tells the selected match with asc_onSetSearchCurrent, but says nothing when there is
 * none; `noMatches` reports that, and that the search has ended.
 */
export const createSearchCommands = (
  api: SearchApi,
  newSettings: () => SearchSettings,
  noMatches: () => void,
): SearchCommands => {
  const settingsFor = settingsMaker(newSettings);
  return {
    ...createFindCommands(api, newSettings, noMatches),
    replace: (query, replacement) =>
      query.text ? api.asc_replaceText(settingsFor(query), replacement, false) !== false : false,
    replaceAll: (query, replacement) => {
      if (query.text) api.asc_replaceText(settingsFor(query), replacement, true);
    },
  };
};

/** What a PDF needs on top (pdf-types.ts `PdfEngineApi`). */
type PdfFindApi = FindApi & {
  asc_SelectSearchElement(id: number): void;
  asc_selectSearchingResults(show: boolean): void;
  getDocumentRenderer(): Pick<PdfRenderer, "fullTextMessageCallback" | "CurrentSearchNavi">;
};

/**
 * Finding in a PDF (pdf/api.js `asc_findText`, `asc_endFindText`), which has no `asc_replaceText`.
 * The first search starts at the page in view. With every match on a page before it, the engine
 * counts them but selects none and does not say so (pdf/src/document.js GetSearchElementId gives an
 * id past the last match); the search then goes on from the first one. While the engine still reads
 * the text of a long PDF, it answers 0 and leaves a callback for when it is done (pdf/src/viewer.js
 * findText). Ours takes its place, so that this late search also goes on from the first match, and
 * `end` drops it, or the page would jump to a match after the bar has closed. The engine keeps the
 * mark of the last selected match when the next search finds nothing (pdf/src/pdfSearch.js Select),
 * so it is dropped before each search. The matches, the selected one too, are marked only when asked to
 * (`asc_selectSearchingResults`; pdf/src/viewer.js drawSearchHighlights, drawCurrentSearchHighlight).
 */
export const createPdfFindCommands = (
  api: PdfFindApi,
  newSettings: () => SearchSettings,
  noMatches: () => void,
  hasMatch: () => boolean,
): FindCommands => {
  const { find, end } = createFindCommands(api, newSettings, noMatches);
  const findInPdf = (query: SearchQuery, forward: boolean): number => {
    const renderer = api.getDocumentRenderer();
    noMatches();
    renderer.CurrentSearchNavi = null;
    api.asc_selectSearchingResults(true);
    const total = find(query, forward);
    if (total > 0 && !hasMatch()) api.asc_SelectSearchElement(0);
    if (renderer.fullTextMessageCallback)
      renderer.fullTextMessageCallback = () => void findInPdf(query, forward);
    return total;
  };
  return {
    find: findInPdf,
    end: () => {
      api.getDocumentRenderer().fullTextMessageCallback = null;
      api.asc_selectSearchingResults(false);
      end();
    },
  };
};
