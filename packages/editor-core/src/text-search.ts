import type { SearchApi, SearchSettings } from "./engine-types";
import { valueIfGranted } from "./lock-answer";
import { createSearchCommands, type SearchCommands, type SearchQuery } from "./search";

/** word/Editor/Search/DocumentSearch.js: Suche des Texteditors; `Replace` sagt, ob es den Treffer ersetzt hat. */
type SearchEngine = { Replace(...args: unknown[]): boolean };

type TextSearchApi = SearchApi &
  Parameters<typeof valueIfGranted>[0] & {
    WordControl: { m_oLogicDocument: { SearchEngine: SearchEngine } };
    asc_GetErrorForReplaceString(replacement: string): string | null;
  };

/** Suchen und Ersetzen im Texteditor, das auch sagt, was daraus wurde (agent.ts). */
export type TextSearchCommands = SearchCommands & {
  /** Ersetzt alle und sagt, wie viele, sobald das gilt: Gesperrte Treffer und Platzhalter bleiben stehen. */
  replaceCounted: (query: SearchQuery, replacement: string) => Promise<number>;
  /** Das erste Zeichen im neuen Text, nach dem sich nur suchen lässt („^#“ ist jede Ziffer); sonst null. */
  notReplaceable: (replacement: string) => string | null;
};

export const isTextSearch = (search: SearchCommands): search is TextSearchCommands =>
  "replaceCounted" in search;

/**
 * Zählt, was `run` ersetzt. `asc_onReplaceAll` reicht dafür nicht: Es zählt auch Treffer im Platzhalter
 * eines Inhaltssteuerelements, die `Replace` stehen lässt (word/Editor/Document.js
 * ReplaceSearchElement).
 */
const countReplaced = (engine: SearchEngine, run: () => void): number => {
  const replace = engine.Replace;
  const done: true[] = [];
  engine.Replace = (...args) => {
    const isReplaced = replace.apply(engine, args);
    if (isReplaced) done.push(true);
    return isReplaced;
  };
  try {
    run();
  } finally {
    engine.Replace = replace;
  }
  return done.length;
};

export const createTextSearchCommands = (
  api: TextSearchApi,
  newSettings: () => SearchSettings,
  noMatches: () => void,
): TextSearchCommands => {
  const search = createSearchCommands(api, newSettings, noMatches);
  return {
    ...search,
    replaceCounted: async (query, replacement) => {
      const engine = api.WordControl.m_oLogicDocument.SearchEngine;
      const replaceAll = () => search.replaceAll(query, replacement);
      return (await valueIfGranted(api, () => countReplaced(engine, replaceAll))) ?? 0;
    },
    notReplaceable: (replacement) => api.asc_GetErrorForReplaceString(replacement),
  };
};
