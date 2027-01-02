import { createStore } from "@schreibzeug/editor-core";

/**
 * Die ID der Person, die zuletzt angemeldet war (router.tsx), für Meldungen und Arbeit, die ihre Seite überdauern.
 * Nicht aus dem Zwischenspeicher der Sitzung: Dort steht niemand mehr, sobald ein 401 sie beendet (main.tsx). Hier
 * bleibt es dann diese Person; meldet sie sich selbst ab, niemand.
 */
export const lastPerson = createStore<string | null>(null);

export const rememberPerson = (userId: string | null): void => lastPerson.set(() => userId);
