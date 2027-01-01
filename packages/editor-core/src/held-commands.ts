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
] as const;

/** Jeder Editor hat davon nur einen Teil. */
export type MovingApi = { [Name in (typeof MOVING)[number]]?: (...args: never[]) => void };

/** Die Suche; Text und Präsentation nehmen andere Angaben als die Tabelle. */
export type HeldSearchApi = {
  asc_findText(...args: never[]): number | null;
  asc_replaceText(...args: never[]): unknown;
  asc_endFindText(): void;
};

type Holding = {
  hasWaiting: () => boolean;
  later: (run: () => void) => void;
  isQueued: () => boolean;
  isPending: () => boolean;
};

const holdingIn = new WeakMap<object, Holding>();

/** Ob Getipptes wartet; eine Suche fände jetzt noch nichts (text-search.ts). */
export const hasHeldInput = (api: object): boolean => holdingIn.get(api)?.hasWaiting() ?? false;

/** Ob schon Tasten warten, nicht nur Text, den die Formelleiste noch aufnimmt. */
export const hasQueuedInput = (api: object): boolean => holdingIn.get(api)?.isQueued() ?? false;

/** Ob noch etwas an die Engine geht, auch ohne Verbindung: Dann ist es Text für die offene Zelle (held-input.ts). */
export const hasPendingInput = (api: object): boolean => holdingIn.get(api)?.isPending() ?? false;

/**
 * Tut etwas erst, wenn da ist, was davor getippt wurde. So warten „Rückgängig“ in der Leiste und die Befehle der
 * Tabelle, die eine Zelle schließen oder die Auswahl versetzen; an `api` selbst nicht, weil die Engine diese Methoden auch von sich aus ruft und
 * ihre Antwort braucht (cell/api.js _prepareSave).
 */
export const afterHeldInput = (api: object, run: () => void): void => {
  const holding = holdingIn.get(api);
  if (holding?.hasWaiting()) holding.later(run);
  else run();
};

/** Wie `afterHeldInput`, `isLocked` aber auch hinter einer Taste, deren Sperre noch läuft: Abgelehnt kommt sie wieder. */
export const behindHeldInput = (api: object, isLocked: boolean, run: () => void): void => {
  const holding = holdingIn.get(api);
  if (holding && (isLocked || holding.hasWaiting())) holding.later(run);
  else run();
};

/**
 * Lässt Suche und Befehle warten, bis da ist, was davor getippt wurde (held-input.ts): Sie versetzen
 * die Auswahl, und der Text ersetzte sonst die Fundstelle oder gleich das ganze Dokument.
 */
export const holdCommands = (
  api: HeldSearchApi & MovingApi,
  hasWaiting: () => boolean,
  later: (run: () => void) => void,
  isQueued: () => boolean = hasWaiting,
  isPending: () => boolean = isQueued,
): void => {
  holdingIn.set(api, { hasWaiting, later, isQueued, isPending });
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
