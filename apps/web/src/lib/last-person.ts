import { createStore } from "@schreibzeug/editor-core";

/**
 * Die ID der Person, die zuletzt angemeldet war (router.tsx), für Meldungen und Arbeit, die ihre Seite überdauern.
 * Nicht aus dem Zwischenspeicher der Sitzung: Der vergisst sie nach fünf Minuten ohne Seitenwechsel. Läuft die Sitzung
 * ab, bleibt es diese Person; meldet sie sich selbst ab, niemand.
 */
export const lastPerson = createStore<string | null>(null);

export const rememberPerson = (userId: string | null): void => lastPerson.set(() => userId);
