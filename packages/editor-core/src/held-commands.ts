import type { SearchApi } from "./engine-types";

/**
 * Befehle der Oberfläche, die die Auswahl versetzen, auch wenn die Engine gerade nichts bearbeiten
 * lässt (word/api.js, slide/api.js; keiner davon fragt vorher nach der globalen Sperre). Alle anderen
 * lehnt sie so lange ab (word/Editor/Document.js CanPerformAction, slide/Editor/Format/Presentation.js
 * Document_Is_SelectionLocked), und der Cursor bleibt stehen.
 */
const MOVING = [
  "asc_EditSelectAll",
  "asc_selectComment",
  "asc_GetNextRevisionsChange",
  "asc_GetPrevRevisionsChange",
  "asc_AcceptChangesBySelection",
  "asc_RejectChangesBySelection",
  "GoToHeader",
  "GoToFooter",
  "asc_CancelHdrFtrEditing",
  "asc_UpdateTableOfContents",
  "AddShapeOnCurrentPage",
  // In einem fremden Absatz (locked-text.ts) nähmen sie sonst zurück, was vor dem Wartenden kam.
  "Undo",
  "Redo",
] as const;

/** Eine Präsentation hat davon nur einen Teil. */
export type MovingApi = { [Name in (typeof MOVING)[number]]?: (...args: never[]) => void };

const waitingIn = new WeakMap<object, () => boolean>();

/** Ob Getipptes wartet; eine Suche fände jetzt noch nichts (text-search.ts). */
export const hasHeldInput = (api: object): boolean => waitingIn.get(api)?.() ?? false;

/**
 * Lässt Suche und Befehle warten, bis da ist, was davor getippt wurde (held-input.ts): Sie versetzen
 * die Auswahl, und der Text ersetzte sonst die Fundstelle oder gleich das ganze Dokument.
 */
export const holdCommands = (
  api: SearchApi & MovingApi,
  hasWaiting: () => boolean,
  later: (run: () => void) => void,
): void => {
  waitingIn.set(api, hasWaiting);
  const inTurn = (run: () => void) => (hasWaiting() ? later(run) : run());
  for (const name of MOVING) {
    const command = api[name];
    if (command) api[name] = (...args) => inTurn(() => command.apply(api, args));
  }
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
  api.asc_endFindText = () => inTurn(() => asc_endFindText.call(api));
};
