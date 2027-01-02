import { type CoreState, hasOwnUnsavedChanges, type OpenedDocument, waitFor } from "@schreibzeug/editor-core";
import type { TextEditor } from "@schreibzeug/text-editor";
import type { useDocumentSave } from "./use-document-save";
import type { SaveOutcome, TextSave } from "./use-text-save";

/** Was das Verlassen von einem offenen Dokument wissen muss (use-leave-after-save.ts). */
export type LeaveSource = {
  /** Ob beim Gehen etwas Eigenes verloren ginge: gefragt im Augenblick, nicht beim letzten Rendern. */
  isUnsaved: () => boolean;
  /** Ob nach einem gelungenen Speichern noch Eigenes offen ist: Jemand hat inzwischen weitergetippt. */
  isTypedOn: () => boolean;
  /** Ob `isTypedOn` sich irren kann: Dann gilt es nach einem zweiten Speichern nicht mehr. */
  isUnsure?: () => boolean;
  /** Ob Speichern gerade erlaubt ist und etwas brächte. */
  canSave: () => boolean;
  save: () => Promise<SaveOutcome>;
  /**
   * Wartet auf das, was vorher ins Dokument muss: Bilder eines Einfügens und zurückgehaltene Tasten. Ergibt, ob
   * etwas kam: Das ist zu speichern, auch wenn die Engine es noch nicht als Änderung gemeldet hat.
   */
  arrived?: () => Promise<boolean>;
  /** Jemand will gehen, oder bleibt nach einer Rückfrage doch. */
  onLeave?: () => void;
  onStay?: () => void;
  /** Die Person geht, ohne dass alles gespeichert ist: Sie verwirft den Rest. */
  onDiscard?: (() => void) | undefined;
};

type LeavableEditor = Pick<OpenedDocument<CoreState>, "leave" | "stay"> & {
  store: Pick<OpenedDocument<CoreState>["store"], "get" | "subscribe">;
};

/**
 * Text, Tabelle, Präsentation und PDF. Eine ausgefallene Engine speichert nichts mehr (docs/internals/collaboration-saving.md,
 * „When an engine fails“), und eine endgültig getrennte (`ended`) hat ihren letzten Versuch von selbst
 * (use-document-save.ts `useLastSave`): Ist danach noch etwas offen, entscheidet die Person.
 */
export const engineLeaving = (
  editor: LeavableEditor | null,
  { save, finished }: Pick<ReturnType<typeof useDocumentSave>, "save" | "finished">,
): LeaveSource | null => {
  if (!editor) return null;
  const { store } = editor;
  const isUnsaved = () => {
    const state = store.get();
    const { document } = state;
    // Was beim Ausfall noch nicht eingefügt war, kommt nicht mehr und hält niemanden auf.
    const pasting = document.pasting && !document.failed;
    return !finished && hasOwnUnsavedChanges({ ...state, document: { ...document, pasting } });
  };
  return {
    isUnsaved,
    // Nicht `isUnsaved`: Bis das Relay ein Speichern bestätigt, gilt auch das Gespeicherte noch als offen. Und was
    // andere inzwischen schreiben, speichern sie selbst. Hatte die Kopie Ungesendetes (`unsentAt`), wächst das
    // Protokoll später um etwas, das sie schon hat.
    isTypedOn: () => {
      const { document, session } = store.get();
      const isSentSince =
        session.lastAuthor === "me" && !session.unsentAt && session.seen !== session.ownSaved;
      const isPasting = document.pasting && !document.failed;
      return document.modified || document.typing || document.held || isPasting || isSentSince;
    },
    // Schweigt das Relay oder ist die Verbindung gerade weg, nennt die Engine das Dokument auch nach dem Speichern
    // geändert (docs/internals/collaboration-saving.md „Saving“). Ein Text, den keine Kopie aufnahm, bleibt dagegen sicher offen.
    isUnsure: () => {
      const { document, session } = store.get();
      const isUnheard = Boolean(session.silent) || !document.connected;
      return isUnheard && !document.typing && !document.held && !document.pasting;
    },
    canSave: () => {
      const { failed, ended } = store.get().document;
      return !failed && !ended;
    },
    save: async () => ((await save()) ? "stored" : "failed"),
    arrived: async () => {
      const isComing = ({ document }: CoreState) => (document.pasting || document.held) && !document.failed;
      if (!isComing(store.get())) return false;
      await waitFor(store, (state) => !isComing(state));
      return !store.get().document.failed;
    },
    onLeave: editor.leave,
    onStay: editor.stay,
  };
};

/** Eine Textdatei. Nach einem Konflikt lehnt der Server jedes Speichern ab: Dann wird gleich gefragt. */
export const textLeaving = (
  editor: Pick<TextEditor, "state"> | null,
  { save, bases, conflict }: Pick<TextSave, "save" | "bases" | "conflict">,
  onDiscard?: () => void,
): LeaveSource | null => {
  if (!editor) return null;
  // Mehr als eine Grundlage: Von einer eigenen Kopie weiß niemand, ob sie ankam (use-text-save.ts `unsure`).
  const isUnsaved = () => editor.state().modified || bases().length > 1;
  return { isUnsaved, isTypedOn: isUnsaved, canSave: () => !conflict, save, onDiscard };
};
