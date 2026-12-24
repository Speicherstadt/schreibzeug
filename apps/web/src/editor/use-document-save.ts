import {
  AUTOSAVE_DELAY,
  autosaveDelay,
  type CoreState,
  type OpenedDocument,
  type SavedDocument,
} from "@schreibzeug/editor-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";

export type DocumentSave = {
  save: () => Promise<unknown>;
  saving: boolean;
  failure: string | null;
};

/**
 * Saving by hand and on its own. In a shared session the changes live only in the relay's memory
 * until someone stores them, so the editor saves a few seconds after the last change: the author
 * of the newest change first, everyone else later if that did not happen (editor-core
 * session-progress.ts). After a failed save it tries again at the slower pace. A document opened
 * read-only is never saved.
 */
export const useDocumentSave = <S extends CoreState>(
  editor: OpenedDocument<S> | null,
  state: S,
  store: (bytes: Uint8Array, session?: SavedDocument["session"]) => Promise<unknown>,
  readOnly = false,
  /** Ob Speichern jetzt das Tippen abschneiden würde (PDF: `typing`). */
  busy?: () => boolean,
): DocumentSave & {
  /** Resolves with whether the document was stored; a failure shows as `failure`. */
  save: () => Promise<boolean>;
} => {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef<Promise<boolean> | null>(null);

  const saveOnce = useCallback(async (): Promise<boolean> => {
    if (!editor) return false;
    setFailure(null);
    try {
      const saved = await editor.save();
      // The upload tells the relay how much of the log it holds (apps/server collab/hub.ts
      // `stored`): in the order the versions are stored, also when the connection dropped meanwhile.
      await store(saved.bytes, saved.session);
      editor.markSaved(saved);
      return true;
    } catch (error) {
      setFailure(
        m.use_document_save_not_saved({ reason: error instanceof Error ? error.message : String(error) }),
      );
      return false;
    }
  }, [editor, store]);

  // A save asked for while one runs follows it, so it holds what was typed meanwhile.
  const save = useCallback(async () => {
    const previous = running.current;
    const next = (previous ?? Promise.resolve(true)).then(saveOnce);
    running.current = next;
    setSaving(true);
    const stored = await next;
    if (running.current === next) {
      running.current = null;
      setSaving(false);
    }
    return stored;
  }, [saveOnce]);

  // Ein Fehler aus der Zeit ohne Verbindung sagt nichts mehr: Der Editor ist zurück, und was noch zu
  // speichern ist, speichert er gleich. Lehnt der Server wieder ab, steht es wieder da.
  const { connected } = state.document;
  useEffect(() => {
    if (connected) setFailure(null);
  }, [connected]);

  const ready = !readOnly && state.status === "ready" && connected;
  const delay = autosaveDelay(state.session, state.document.modified);
  const wait = delay === null ? null : failure ? AUTOSAVE_DELAY.fallback : delay;

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new change starts the wait again
  useEffect(() => {
    if (!ready || saving || wait === null) return;
    let timer: ReturnType<typeof setTimeout>;
    // Würde Speichern das Tippen abschneiden (in ein Formular- oder Textfeld eines PDFs, editor-core
    // pdf.ts isTyping), wartet es eine weitere Runde; ist das Feld verlassen, wird gespeichert.
    const saveWhenFree = () => {
      if (busy?.()) timer = setTimeout(saveWhenFree, wait);
      else void save();
    };
    timer = setTimeout(saveWhenFree, wait);
    return () => clearTimeout(timer);
  }, [ready, saving, wait, save, busy, state.session.seen]);

  return { save, saving, failure };
};
