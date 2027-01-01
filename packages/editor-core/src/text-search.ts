import type { SearchApi, SearchSettings } from "./engine-types";
import { hasHeldInput } from "./held-commands";
import { valueIfGranted } from "./lock-answer";
import { createSearchCommands, type SearchCommands, type SearchQuery, settingsMaker } from "./search";

/** word/Editor/Search/DocumentSearch.js: Suche des Texteditors; `Replace` sagt, ob es den Treffer ersetzt hat. */
type SearchEngine = { Replace(...args: unknown[]): boolean };

type LogicDocument = {
  /** Sucht, ohne etwas auszuwählen (word/Editor/Document.js Search). */
  Search(settings: SearchSettings): { Count: number };
  SearchEngine: SearchEngine;
};

type TextSearchApi = SearchApi &
  Parameters<typeof valueIfGranted>[0] & {
    WordControl: { m_oLogicDocument: LogicDocument };
  };

/** Suchen und Ersetzen im Texteditor, das auch sagt, was daraus wurde (agent.ts). */
export type TextSearchCommands = SearchCommands & {
  /**
   * Wie oft der Text vorkommt. Anders als `find` wählt es keinen Treffer aus: Was die Person weitertippt,
   * überschriebe ihn sonst.
   */
  count: (query: SearchQuery) => number;
  /** Ersetzt alle und sagt, wie viele, sobald das gilt: Gesperrte Treffer und Platzhalter bleiben stehen. */
  replaceCounted: (query: SearchQuery, replacement: string) => Promise<number>;
  /** Ob die Suche wartet, bis Getipptes im Dokument steht; so lange fände sie nichts. */
  isWaiting: () => boolean;
};

export const isTextSearch = (search: SearchCommands): search is TextSearchCommands =>
  "replaceCounted" in search;

/**
 * Zählt, was `run` ersetzt. `asc_onReplaceAll` reicht dafür nicht: Es zählt auch Treffer im Platzhalter
 * eines Inhaltssteuerelements, die `Replace` stehen lässt (word/Editor/Document.js
 * ReplaceSearchElement).
 */
const countReplaced = ({ SearchEngine: engine }: LogicDocument, run: () => void): number => {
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
  const settingsFor = settingsMaker(newSettings);
  return {
    ...search,
    count: (query) => api.WordControl.m_oLogicDocument.Search(settingsFor(query)).Count,
    replaceCounted: async (query, replacement) => {
      const logicDocument = api.WordControl.m_oLogicDocument;
      const replaceAll = () => search.replaceAll(query, replacement);
      return (await valueIfGranted(api, () => countReplaced(logicDocument, replaceAll))) ?? 0;
    },
    isWaiting: () => hasHeldInput(api),
  };
};
