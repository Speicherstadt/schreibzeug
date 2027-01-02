import { useId, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import { Button, WRAPPING } from "../ui/button";
import { Dialog } from "../ui/dialog";

export type ConflictDialogProps = {
  open: boolean;
  /** Lädt die inzwischen gespeicherte Fassung; erst das Ergebnis aufzurufen verwirft diesen Text und zeigt sie. */
  onReload: () => Promise<() => void>;
  /** Keeps this text as a new file. */
  onSaveCopy: () => Promise<void>;
  /** Was einer schon angelegten Kopie fehlt (use-text-copy.ts). */
  note?: string | null;
  onClose: () => void;
};

/**
 * Jemand hat die Textdatei gespeichert, nachdem sie hier aufging (use-text-save.ts): Speichern überschriebe diese
 * Änderung, deshalb wird nichts gespeichert, bis die Person wählt. Der Hauptknopf ist die Antwort, die nichts
 * verliert (DESIGN.md, „Bausteine“).
 */
export const ConflictDialog = ({ open, onReload, onSaveCopy, note, onClose }: ConflictDialogProps) => {
  const textId = useId();
  const noteId = useId();
  const [busy, setBusy] = useState<"copy" | "reload" | null>(null);
  const tries = useRef(0);
  const [failure, setFailure] = useState<string | null>(null);
  const close = () => {
    // Nach einem Klick daneben meldet der Browser das Schließen noch einmal.
    if (!open) return;
    // Eine gelesene Meldung stünde beim nächsten Öffnen sonst noch da; scheitert die Kopie erst nach dem
    // Schließen, hat sie noch niemand gelesen, und sie bleibt.
    setFailure(null);
    // Wer weiterschreibt, behält seinen Text, auch wenn die neue Fassung danach ankommt.
    tries.current += 1;
    if (busy === "reload") setBusy(null);
    onClose();
  };
  const reload = async () => {
    tries.current += 1;
    const current = tries.current;
    setBusy("reload");
    setFailure(null);
    try {
      const show = await onReload();
      if (tries.current === current) show();
    } catch (error) {
      if (tries.current !== current) return;
      setFailure(m.conflict_dialog_not_loaded({ reason: messageOf(error) }));
      setBusy(null);
    }
  };
  return (
    <Dialog
      open={open}
      title={m.conflict_dialog_title()}
      describedBy={note ? `${textId} ${noteId}` : textId}
      // Er kommt von selbst, vielleicht mitten ins Tippen am Dateinamen.
      uninvited
      onClose={close}
    >
      <p id={textId} className="m-0 text-sm text-[var(--muted-foreground)]">
        {m.conflict_dialog_text()}
      </p>
      {/* Nicht jeder Screenreader sagt den neuen Namen des Knopfs an. `aria-atomic`: ohne den Hinweis noch einmal. */}
      <div role="status" aria-atomic={false} className="not-has-[p]:sr-only">
        {busy === "reload" && <span className="sr-only">{m.page_states_loading()}</span>}
        {note && (
          <p id={noteId} className="m-0 text-sm">
            {note}
          </p>
        )}
      </div>
      {failure && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {failure}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="primary"
          className={WRAPPING}
          busy={busy !== null}
          onClick={async () => {
            setBusy("copy");
            setFailure(null);
            await onSaveCopy().catch((error: unknown) => setFailure(messageOf(error)));
            setBusy(null);
          }}
        >
          {busy === "copy" ? m.conflict_dialog_creating() : m.conflict_dialog_save_copy()}
        </Button>
        <Button variant="outline" className={WRAPPING} busy={busy !== null} onClick={reload}>
          {busy === "reload" ? m.page_states_loading() : m.conflict_dialog_reload()}
        </Button>
      </div>
    </Dialog>
  );
};
