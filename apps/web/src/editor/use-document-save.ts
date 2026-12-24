import {
  AUTOSAVE_DELAY,
  autosaveDelay,
  type CollabChannel,
  type CoreState,
  hasUnsavedChanges,
  type OpenedDocument,
  type SavedDocument,
} from "@schreibzeug/editor-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import type { OpenedFile } from "./opened-file";

/** Wie oft nachgesehen wird, ob ein Textfeld verlassen ist, wenn es eilt (der Server fährt herunter). */
const BUSY_POLL_MS = 500;

/** Fährt der Server herunter, liegt mindestens so viel zwischen zwei Speichern: Jedes ist eine Version. */
const CLOSING_PAUSE_MS = 1_000;

export type DocumentSave = {
  save: () => Promise<unknown>;
  saving: boolean;
  failure: string | null;
};

export type SaveOptions = {
  readOnly?: boolean | undefined;
  /** Ob Speichern jetzt das Tippen abschneiden würde (PDF: `typing`). */
  busy?: (() => boolean) | undefined;
  /** Die Sitzung, wenn das Dokument eine hat. */
  channel?: Pick<CollabChannel, "answerClosing"> | undefined;
};

export const saveOptionsOf = (file: OpenedFile, busy?: () => boolean): SaveOptions => ({
  readOnly: file.readOnly,
  busy,
  channel: file.collaboration?.channel,
});

/** Sagt dem Server, der herunterfährt, ob hier noch etwas offen ist: So lange wartet er kurz. */
const useClosingAnswer = (state: CoreState, saving: boolean, channel: SaveOptions["channel"]) => {
  const asked = state.session.closing && state.document.connected;
  const pending = saving || hasUnsavedChanges(state);
  useEffect(() => {
    if (asked) channel?.answerClosing(pending);
  }, [asked, pending, channel]);
};

/**
 * Saving by hand and on its own. In a shared session the changes live only in the relay until
 * someone stores them, so the editor saves a few seconds after the last change, or at once when the
 * server says it is shutting down: the author of the newest change first, everyone else later if
 * that did not happen (editor-core session-progress.ts). After a failed save it tries again at the slower pace. A document opened
 * read-only is never saved.
 */
export const useDocumentSave = <S extends CoreState>(
  editor: OpenedDocument<S> | null,
  state: S,
  store: (bytes: Uint8Array, session?: SavedDocument["session"]) => Promise<unknown>,
  { readOnly = false, busy, channel }: SaveOptions = {},
): DocumentSave & {
  /** Resolves with whether the document was stored; a failure shows as `failure`. */
  save: () => Promise<boolean>;
} => {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const savedAt = useRef(Number.NEGATIVE_INFINITY);
  const closing = useRef(false);
  closing.current = state.session.closing;
  useClosingAnswer(state, saving, readOnly ? undefined : channel);

  const saveOnce = useCallback(async (): Promise<boolean> => {
    if (!editor) return false;
    setFailure(null);
    savedAt.current = Date.now();
    try {
      const saved = await editor.save();
      // The upload tells the relay how much of the log it holds (apps/server collab/hub.ts
      // `stored`): in the order the versions are stored, also when the connection dropped meanwhile.
      await store(saved.bytes, saved.session);
      editor.markSaved(saved);
      return true;
    } catch (error) {
      // Der Server ist schon weg: Das sagt die Statuszeile, und wieder verbunden wird gespeichert.
      if (closing.current) return false;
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

  const ready = !readOnly && state.status === "ready" && state.document.connected;
  const delay = autosaveDelay(state.session, state.document.modified);
  const wait = delay === null ? null : failure ? AUTOSAVE_DELAY.fallback : delay;

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new change starts the wait again
  useEffect(() => {
    if (!ready || saving || wait === null) return;
    let timer: ReturnType<typeof setTimeout>;
    // Würde Speichern das Tippen abschneiden (in ein Formular- oder Textfeld eines PDFs, editor-core
    // pdf.ts isTyping), wartet es eine weitere Runde; ist das Feld verlassen, wird gespeichert.
    const saveWhenFree = () => {
      if (busy?.()) timer = setTimeout(saveWhenFree, Math.max(wait, BUSY_POLL_MS));
      else void save();
    };
    const pause = closing.current ? savedAt.current + CLOSING_PAUSE_MS - Date.now() : 0;
    timer = setTimeout(saveWhenFree, Math.max(wait, pause));
    return () => clearTimeout(timer);
  }, [ready, saving, wait, save, busy, state.session.seen]);

  return { save, saving, failure };
};
