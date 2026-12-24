import type { SearchApi } from "./engine-types";

/**
 * Lässt die Suche warten, bis da ist, was davor getippt wurde (held-input.ts): Sie wählt die
 * Fundstelle aus, und der Text ersetzte sie sonst.
 */
export const holdSearch = (
  api: SearchApi,
  hasWaiting: () => boolean,
  later: (run: () => void) => void,
): void => {
  const { asc_findText, asc_replaceText, asc_endFindText } = api;
  api.asc_findText = (...args) => {
    if (!hasWaiting()) return asc_findText.apply(api, args);
    later(() => asc_findText.apply(api, args));
    // Wie viele Treffer es gibt, meldet die Engine dann mit asc_onSetSearchCurrent.
    return 0;
  };
  api.asc_replaceText = (...args) => {
    if (!hasWaiting()) return asc_replaceText.apply(api, args);
    later(() => asc_replaceText.apply(api, args));
    return undefined;
  };
  api.asc_endFindText = () => {
    if (hasWaiting()) later(() => asc_endFindText.call(api));
    else asc_endFindText.call(api);
  };
};
