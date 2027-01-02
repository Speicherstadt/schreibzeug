import {
  AUTOSAVE_DELAY,
  autosaveDelay,
  type CollabChannel,
  type CoreState,
  hasOwnUnsavedChanges,
  hasUnsavedChanges,
  type OpenedDocument,
  type SavedDocument,
} from "@schreibzeug/editor-core";
import type { SessionSave } from "@schreibzeug/files-api";
import { useCallback, useEffect, useRef, useState } from "react";
import { isChangedSince, isLost, messageOf, ownFailure } from "../api/client";
import type { MadeFrom } from "../api/files";
import { m } from "../paraglide/messages";
import { inEditor } from "./in-editor";
import type { OnReplace } from "./props";
import { useServerClosing } from "./use-server-closing";

/** So oft fragt es mindestens nach, ob ein Textfeld verlassen ist; der letzte Rest wartet sonst gar nicht. */
const BUSY_RETRY_MS = 1_000;

/**
 * Ob die Person seit der Kopie etwas eingegeben hat. Was die Kopie vom Protokoll hält, ist gespeichert: Das Relay sagt
 * es ohne Verbindung nicht.
 */
const hasTypedSince = ({ seen }: SavedDocument, { session, ...state }: CoreState): boolean =>
  hasOwnUnsavedChanges({ ...state, session: { ...session, saved: Math.max(session.saved, seen) } });

/** Speichert eine Datei an die Stelle der offenen, gemacht aus `copy`. */
export type ReplaceWith = (bytes: Uint8Array, from: MadeFrom, copy: SavedDocument) => Promise<void>;

/**
 * Storing a file made from the document as the newest version (OCR, digital signature), as long as
 * the engine has not failed; both take a while, so it is asked once the file is made.
 *
 * Sie öffnet sich nicht, wenn die Person seit der Kopie etwas eingegeben hat: Es stünde nur noch hier. Dann geht es
 * weiter wie bei allen anderen, die das Dokument offen haben (use-reopen.ts `useReopenUnused`).
 */
export const replaceUnlessFailed = (
  editor: { store: { get: () => CoreState }; markSaved: (copy: SavedDocument) => void } | null,
  onReplace: OnReplace | undefined,
): ReplaceWith | undefined =>
  onReplace &&
  (async (bytes, from, copy) => {
    if (editor?.store.get().document.failed) throw ownFailure(m.use_document_save_engine_failed());
    const openStored = await onReplace(bytes, from);
    editor?.markSaved(copy);
    if (!editor || !hasTypedSince(copy, editor.store.get())) openStored();
  });

type StoreCopy = (bytes: Uint8Array, session?: SessionSave) => Promise<unknown>;

/**
 * Ob die Kopie einer weggeschickten Engine halten kann, was das Relay nicht mehr annahm (collab/limits.ts). Gesendet hat
 * sie es, deshalb nennt `unsentAt` es nicht immer; aber ohne Antwort darauf gilt das Dokument weiter als geändert
 * (cell/api.js asc_isDocumentModified, word/api.js isDocumentModified: `canSave`).
 */
const mayHoldUnsent = ({ modified, typing, held, pasting }: CoreState["document"]): boolean =>
  modified || typing || held || pasting;

/**
 * Speichert die letzte Kopie so einer Engine an Stelle des gemeinsamen Dokuments: Die anderen speicherten sonst ohne
 * das weiter. Mit dieser Version endet deren Sitzung, und sie öffnen sie.
 *
 * Fehlt der Kopie eine Änderung, geht das nicht. Dann bleibt das gewöhnliche Speichern. Meist lehnt der Server auch
 * das ab; nimmt er es an (die Sitzung der Kopie verfiel, und eine andere läuft), ist sie nur eine Version unter den
 * anderen, und was zurückkommt, sagt es.
 */
const storeLast = async (
  store: StoreCopy,
  { bytes, session }: SavedDocument,
): Promise<"newest" | "aside"> => {
  try {
    await store(bytes, session && { ...session, replaces: true });
    return "newest";
  } catch (error) {
    if (!session || !isChangedSince(error)) throw error;
  }
  await store(bytes, session);
  return "aside";
};

/** `auto`: Es speichert von selbst und lässt eine offene Zelle offen (editor-core cell-saving.ts). */
type SaveOptions = { auto: boolean };

/** `last`: Die Engine war schon getrennt, als es begann (`useLastSave`). Einer Kopie von vorher kann das Letzte fehlen. */
type SaveOnce = (options: SaveOptions & { last: boolean }) => Promise<boolean>;

export type DocumentSave = {
  save: () => Promise<unknown>;
  saving: boolean;
  failure: string | null;
};

/**
 * Ist die Engine endgültig getrennt (editor-core `ended`), speichert der Editor einmal, was noch offen
 * ist, und dann nichts mehr: Seine Kopie bekommt keine Änderungen der anderen, und ungesendeter Text
 * bliebe für ihn immer offen. Fehlt ihr schon etwas, lehnt der Server ab (collab/restart.ts `isOld`).
 * Scheitert der Versuch, versucht er es nicht von selbst wieder (`tried`), aber von Hand geht es: Der
 * Fehler kann vorübergehen (volle Platte, kein Netz), und der Rest steht sonst nur in diesem Tab. Ist nichts
 * offen (`nothingLeft`), versucht er nichts: Ein Fehlschlag klänge nach einem Verlust, den es nicht gibt.
 */
const useLastSave = (ended: boolean, nothingLeft: boolean, saveOnce: SaveOnce) => {
  const over = useRef(ended);
  over.current = ended;
  const empty = useRef(nothingLeft);
  empty.current = nothingLeft;
  const kept = useRef(false);
  const [tried, setTried] = useState(false);
  const [finished, setFinished] = useState(false);
  const attempt = useCallback(
    async (options: SaveOptions): Promise<boolean> => {
      if (!over.current) return saveOnce({ ...options, last: false });
      if (kept.current || empty.current) return true;
      const stored = await saveOnce({ ...options, last: true });
      kept.current = stored;
      setTried(true);
      setFinished(stored);
      return stored;
    },
    [saveOnce],
  );
  return { attempt, tried, finished };
};

/**
 * Saving by hand and on its own. In a shared session no version holds the changes
 * until someone saves, so the editor saves a few seconds after the last change: the author
 * of the newest change first, everyone else later if that did not happen (editor-core
 * session-progress.ts), and earlier when the server is about to stop and asks for it
 * (use-server-closing.ts). After a failed save it tries again at the slower pace, unless the engine
 * is disconnected for good (`useLastSave`). A document opened read-only is never saved, nor one whose
 * engine failed (core-state.ts `failed`): its copy lacks what the others typed since, and as the
 * newest version it would take that away from them.
 */
export const useDocumentSave = <S extends CoreState>(
  editor: OpenedDocument<S> | null,
  state: S,
  store: StoreCopy,
  {
    readOnly = false,
    busy,
    file,
  }: {
    readOnly?: boolean;
    /** Ob das Autosave warten soll: Es schnitte das Tippen ab (PDF: `typing`) oder brächte nichts (Tabelle: `copyLacks`). */
    busy?: (() => boolean) | undefined;
    /** Die Sitzung der Datei: Darüber bittet der Server um ein Speichern, bevor er endet. */
    file?: { collaboration?: { channel: Pick<CollabChannel, "observe"> } };
  } = {},
): DocumentSave & {
  /** Resolves with whether the document was stored; a failure shows as `failure`. */
  save: (options?: Partial<SaveOptions>) => Promise<boolean>;
  /** Die Engine ist endgültig getrennt, und ihr Rest ist gespeichert: Mehr kommt hier nicht. */
  finished: boolean;
  /** Der Server hat angekündigt, dass er neu startet: Das ist der Grund, wenn die Verbindung fehlt. */
  restarting: boolean;
} => {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** Die letzte Kopie ist gespeichert, aber die anderen arbeiten vielleicht ohne sie weiter (`storeLast`). */
  const [isAside, setIsAside] = useState(false);
  const running = useRef<Promise<boolean> | null>(null);

  const saveOnce = useCallback<SaveOnce>(
    async ({ auto, last }) => {
      // Read from the store, not from `state`: a save may have waited here for the one before it.
      if (!editor || editor.store.get().document.failed) return false;
      const wasOpen = hasUnsavedChanges(editor.store.get());
      const isReplacing = last && mayHoldUnsent(editor.store.get().document);
      try {
        const saved = await inEditor(() => editor.save({ auto }), m.use_document_save_editor_failed());
        // The upload tells the relay how much of the log it holds (apps/server collab/saves.ts
        // `stored`): in the order the versions are stored, also when the connection dropped meanwhile.
        const storing =
          isReplacing || (last && saved.unsentAt)
            ? storeLast(store, saved)
            : store(saved.bytes, saved.session);
        const place = await storing.catch((error: unknown) => {
          if (error instanceof Error && isLost(error)) editor.markMaybeSaved(saved);
          throw error;
        });
        editor.markSaved(saved);
        setIsAside(place === "aside");
        // Erst jetzt: Bis dahin gilt der Fehler vom letzten Mal, sonst sagt ihn ein Screenreader bei jedem
        // Versuch neu an, und die Zeile unter der Kopfzeile verschöbe das Dokument.
        setFailure(null);
        return true;
      } catch (error) {
        // Ist inzwischen nichts mehr offen (siehe unten `open`), sagt auch dieser Fehler nichts mehr. War es
        // das schon vorher nicht, hat jemand von Hand gespeichert und wartet auf die Antwort.
        if (wasOpen && !hasUnsavedChanges(editor.store.get())) return false;
        const reason = messageOf(error);
        // Endgültig getrennt: Was das Relay nicht mehr annahm, steht nur in diesem Tab und wäre neu geladen weg.
        const { ended } = editor.store.get().document;
        setFailure(ended ? m.use_document_save_ended({ reason }) : m.use_document_save_not_saved({ reason }));
        return false;
      }
    },
    [editor, store],
  );

  const { connected, ended } = state.document;
  const { restarting, saveAfter, answer } = useServerClosing(file?.collaboration?.channel, state);
  const { attempt, tried, finished } = useLastSave(ended, !hasUnsavedChanges(state), saveOnce);

  // A save asked for while one runs follows it, so it holds what was typed meanwhile.
  const save = useCallback(
    async ({ auto = false }: Partial<SaveOptions> = {}) => {
      const previous = running.current;
      const next = (previous ?? Promise.resolve(true)).then(() => attempt({ auto }));
      running.current = next;
      setSaving(true);
      const stored = await next;
      if (running.current === next) {
        running.current = null;
        setSaving(false);
      }
      return stored;
    },
    [attempt],
  );

  const ready = !readOnly && state.status === "ready" && (ended ? !tried : connected);
  const delay = autosaveDelay(state.session, state.document.modified);
  const open = delay !== null;

  // Ein Fehler aus der Zeit ohne Verbindung sagt nichts mehr, wenn der Editor zurück ist: Was noch zu
  // speichern ist, speichert er gleich, und lehnt der Server wieder ab, steht es wieder da. Ebenso, wenn
  // er aufgibt und alles gespeichert ist: Sonst verdeckte der Fehler, dass nur neu laden hilft.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur der Wechsel zählt; wer weitertippt, hat nichts gespeichert
  useEffect(() => {
    if (ended ? !open : connected) setFailure(null);
  }, [connected, ended]);

  // Ist nichts mehr offen, weil jemand anderes gespeichert hat oder nach „Rückgängig“, gilt auch der Fehler nicht mehr.
  useEffect(() => {
    if (!open) setFailure(null);
  }, [open]);

  const pause = failure ? AUTOSAVE_DELAY.fallback : (delay ?? 0);
  const wait = delay === null ? null : ended ? 0 : Math.min(pause, saveAfter ?? pause);

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new change starts the wait again
  useEffect(() => {
    if (!ready || saving || wait === null) return;
    let timer: ReturnType<typeof setTimeout>;
    // Würde Speichern das Tippen abschneiden (in ein Formular- oder Textfeld eines PDFs, editor-core
    // pdf.ts isTyping), wartet es eine weitere Runde; ist das Feld verlassen, wird gespeichert.
    const saveWhenFree = () => {
      if (busy?.()) timer = setTimeout(saveWhenFree, Math.max(wait, BUSY_RETRY_MS));
      else {
        answer();
        void save({ auto: true });
      }
    };
    timer = setTimeout(saveWhenFree, wait);
    return () => clearTimeout(timer);
  }, [ready, saving, wait, save, busy, answer, state.session.seen]);

  // Wer selbst speichert, wartet auf eine Antwort: Auch derselbe Grund ist dann eine neue Ansage.
  const saveByHand = useCallback(() => {
    setFailure(null);
    return save();
  }, [save]);

  const shown = failure ?? (isAside ? m.use_document_save_aside() : null);
  return { save: saveByHand, saving, failure: shown, finished, restarting };
};
