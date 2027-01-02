import type { TextForm } from "@schreibzeug/text-editor/codec";

/** Was eine Textdatei beim Ende der Sitzung noch nicht gespeichert hatte. */
export type UnsavedText = {
  text: string;
  form: TextForm;
  /** Die Versionen, über die es speichern darf (use-text-save.ts `bases`): die, von der es ausging, zuerst. */
  bases: string[];
};

/** `name`: wie die Datei heißt, für die Rückfrage vor dem Schließen (account/waiting-text.tsx). */
type TextDraft = UnsavedText & { userId: string; fileId: string; name: string };

const KEY = "schreibzeug.text-drafts";

/**
 * Der Browser kann den Speicher verweigern (privates Fenster, gesperrter Frame, voll); dann ist es `null`.
 * Als `function`, weil i18n.test.ts `<T>(` für JSX hielte.
 */
function attempt<T>(use: () => T): T | null {
  try {
    return use();
  } catch {
    return null;
  }
}

/**
 * Ungespeicherter Text, während die Person sich wieder anmeldet (docs/internals/text-internals.md „Saving“). Er bleibt im
 * Arbeitsspeicher dieses Tabs und nur für ihr Konto. Allein der Weg über einen anderen Dienst lädt die Seite
 * neu: Dafür liegt er so lange im `sessionStorage` des Tabs, bis die App wieder da ist.
 */
export const createTextDrafts = (
  storage: () => Storage = () => sessionStorage,
  stopLeaving: () => void = () => window.stop(),
) => {
  const drafts = new Map<string, TextDraft>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };

  /** Solange die Frage offen ist, ob das Fenster zugehen darf (`hold`). */
  const question: { answered: Promise<void> | null } = { answered: null };

  /** Geht den Weg, auf dem die Seite schon ist, noch einmal: Bis der andere Dienst antwortet, steht sie noch da. */
  const way: { again: (() => Promise<void>) | null } = { again: null };

  /** Was für den Weg über einen anderen Dienst abgelegt ist. */
  const stored = () => attempt(() => storage().getItem(KEY));
  const parsed = (text: string) => attempt(() => JSON.parse(text) as TextDraft[]) ?? [];

  /** Holt zurück, was vor dem Verlassen der Seite abgelegt wurde, und löscht es dort. */
  const pickUp = () => {
    way.again = null;
    const found = stored();
    if (!found) return;
    attempt(() => storage().removeItem(KEY));
    for (const draft of parsed(found)) drafts.set(draft.fileId, draft);
    changed();
  };

  const waiting = () => (drafts.size > 0 ? [...drafts.values()] : parsed(stored() ?? "[]"));

  return {
    pickUp,
    keep: (draft: TextDraft) => {
      drafts.set(draft.fileId, draft);
      changed();
    },
    /** Diese Person ist angemeldet: Was jemand anderem gehört, ist damit weg. */
    keepOnlyFor: (userId: string) => {
      pickUp();
      for (const draft of [...drafts.values()]) if (draft.userId !== userId) drafts.delete(draft.fileId);
      changed();
    },
    /** Wer sich selbst abmeldet, lässt nichts zurück, auch nicht für die Person, die danach an den Browser geht. */
    forget: () => {
      pickUp();
      drafts.clear();
      changed();
    },
    /** Der Text der Datei; er wartet weiter, bis der Editor ihn hat (`drop`). */
    read: (fileId: string): UnsavedText | null => drafts.get(fileId) ?? null,
    drop: (fileId: string) => {
      if (drafts.delete(fileId)) changed();
    },
    /** Ob Text verloren ginge, wenn die Seite jetzt schließt. */
    isWaiting: () => drafts.size > 0,
    /**
     * Ob er mit dem Fenster verloren ginge. Auch, wenn er schon für den Weg über einen anderen Dienst abgelegt ist:
     * Bis der Server antwortet, steht die Seite noch da.
     */
    isInWindow: () => drafts.size > 0 || Boolean(stored()),
    /** Wie die Datei heißt, deren Text wartet; `null`, wenn es keine oder mehrere sind. */
    fileName: (): string | null => {
      const [only, ...others] = waiting();
      return (others.length === 0 && only?.name) || null;
    },
    /** Ruft `listener` nach jeder Änderung; ergibt, was das beendet. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /**
     * Hält den Weg aus der Seite auf, bis das Ergebnis gerufen wird. Ginge sie, während die Person noch gefragt
     * wird, bekäme die Desktop-App keine Antwort mehr und schlösse das Fenster. Ist sie schon unterwegs, bricht
     * das den Weg ab, und danach beginnt er von vorn: Der abgebrochene kann beim Server schon verbraucht sein.
     */
    hold: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      question.answered = promise;
      if (way.again) stopLeaving();
      return () => {
        question.answered = null;
        resolve();
        // Scheitert er jetzt, wartet der Text wieder hier, und das Formular daneben geht noch.
        way.again?.().catch(() => {});
        way.again = null;
      };
    },
    /**
     * Für einen Weg, der die Seite verlässt und zu ihr zurückführt; scheitert er, bleibt alles hier. `prepare` fragt
     * nach ihm und ergibt, was ihn geht.
     */
    across: async (prepare: () => Promise<() => void>) => {
      way.again = null;
      if (drafts.size > 0) {
        const isStored = attempt(() => {
          storage().setItem(KEY, JSON.stringify([...drafts.values()]));
          return true;
        });
        if (isStored) {
          drafts.clear();
          changed();
        }
      }
      const leave = async () => {
        try {
          const go = await prepare();
          await question.answered;
          way.again = leave;
          go();
        } catch (error) {
          pickUp();
          throw error;
        }
      };
      await leave();
    },
  };
};

export const textDrafts = createTextDrafts();
