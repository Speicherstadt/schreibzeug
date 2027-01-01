import type { TextForm } from "@schreibzeug/text-editor/codec";

/** Was eine Textdatei beim Ende der Sitzung noch nicht gespeichert hatte. */
export type UnsavedText = {
  text: string;
  form: TextForm;
  /** Die Versionen, über die es speichern darf (use-text-save.ts `bases`): die, von der es ausging, zuerst. */
  bases: string[];
};

type TextDraft = UnsavedText & { userId: string; fileId: string };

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
export const createTextDrafts = (storage: () => Storage = () => sessionStorage) => {
  const drafts = new Map<string, TextDraft>();

  /** Holt zurück, was vor dem Verlassen der Seite abgelegt wurde, und löscht es dort. */
  const pickUp = () => {
    const stored = attempt(() => storage().getItem(KEY));
    if (!stored) return;
    attempt(() => storage().removeItem(KEY));
    const found = attempt(() => JSON.parse(stored) as TextDraft[]) ?? [];
    for (const draft of found) drafts.set(draft.fileId, draft);
  };

  return {
    pickUp,
    keep: (draft: TextDraft) => void drafts.set(draft.fileId, draft),
    /** Diese Person ist angemeldet: Was jemand anderem gehört, ist damit weg. */
    keepOnlyFor: (userId: string) => {
      pickUp();
      for (const draft of [...drafts.values()]) if (draft.userId !== userId) drafts.delete(draft.fileId);
    },
    /** Wer sich selbst abmeldet, lässt nichts zurück, auch nicht für die Person, die danach an den Browser geht. */
    forget: () => {
      pickUp();
      drafts.clear();
    },
    /** Gibt den Text der Datei heraus, einmal: Danach hat ihn der Editor. */
    take: (fileId: string): UnsavedText | null => {
      const draft = drafts.get(fileId) ?? null;
      drafts.delete(fileId);
      return draft;
    },
    /** Ob Text verloren ginge, wenn die Seite jetzt schließt. */
    isWaiting: () => drafts.size > 0,
    /** Für einen Weg, der die Seite verlässt und zu ihr zurückführt; scheitert er, bleibt alles hier. */
    across: async (leave: () => Promise<void>) => {
      if (drafts.size > 0) {
        const stored = attempt(() => {
          storage().setItem(KEY, JSON.stringify([...drafts.values()]));
          return true;
        });
        if (stored) drafts.clear();
      }
      try {
        await leave();
      } catch (error) {
        pickUp();
        throw error;
      }
    },
  };
};

export const textDrafts = createTextDrafts();
