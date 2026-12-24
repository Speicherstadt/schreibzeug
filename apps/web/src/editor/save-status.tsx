import { type CoreState, hasUnsavedChanges } from "@schreibzeug/editor-core";
import { Check, Dot, Eye, LoaderCircle, WifiOff } from "lucide-react";
import { useEffect } from "react";
import { useReportUnsaved } from "../embed/bridge";
import { m } from "../paraglide/messages";

type Status = "loading" | "ready" | "error";

type StatusFacts = {
  status: Status;
  readOnly: boolean;
  modified: boolean;
  saving: boolean;
  connected: boolean;
  restarting: boolean;
  failure: string | null;
};

const statusText = (facts: StatusFacts): string => {
  const { status, readOnly, modified, saving, connected, restarting, failure } = facts;
  if (failure) return failure;
  if (status === "loading") return m.save_status_opening();
  if (status === "error") return m.save_status_open_failed();
  if (!connected) return restarting ? m.save_status_restarting() : m.save_status_reconnecting();
  if (readOnly) return m.save_status_read_only();
  if (saving) return m.save_status_saving();
  return modified ? m.save_status_unsaved() : m.save_status_saved();
};

/** Asks before the tab closes while there are changes the server does not have yet. */
const useLeaveWarning = (active: boolean) => {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
};

/** What the header says of an open file, whichever editor holds it. */
export type DocumentStatus = {
  status: "loading" | "ready" | "error";
  /** Changes the server does not have yet. */
  modified: boolean;
  connected: boolean;
  /** Der Server hat angekündigt, dass er neu startet: Das ist der Grund, wenn die Verbindung fehlt. */
  restarting?: boolean;
  /** Der Editor nimmt nichts mehr an, bis die Seite neu geladen ist (editor-core `ended`). */
  ended?: boolean;
};

/** An engine editor's state as the header shows it. */
export const documentStatusOf = (state: CoreState, { finished }: { finished: boolean }): DocumentStatus => ({
  status: state.status,
  modified: !finished && hasUnsavedChanges(state),
  connected: state.document.connected,
  restarting: state.session.closing,
  ended: state.document.ended,
});

export type SaveStatusProps = {
  document: DocumentStatus;
  /** Why the editor could not open, if it could not. */
  failure: string | null;
  saving: boolean;
  saveFailure: string | null;
  readOnly: boolean;
};

/** Am Handy nur, was zu tun ist, dafür immer ganz zu sehen; wer nur ansieht, hat nichts bearbeitet. */
const EndedText = ({ readOnly }: { readOnly: boolean }) => (
  <>
    {m.save_status_ended()}
    <span className="hidden sm:inline">
      {readOnly ? m.save_status_ended_viewing() : m.save_status_ended_editing()}
    </span>
  </>
);

/** What happens to the file: opening, saving, saved, connection lost or ended, or only looking. */
export const SaveStatus = ({ document, failure, saving, saveFailure, readOnly }: SaveStatusProps) => {
  const status: Status = failure ? "error" : document.status;
  const { connected } = document;
  // What a viewer sees may not be stored yet, but that is for the editors to save.
  const modified = !readOnly && document.modified;
  // Erst speichert der Editor, was noch offen ist; vorher rät die Zeile nicht zum Neuladen.
  const ended = Boolean(document.ended) && !saving && !modified;
  useLeaveWarning(modified);
  useReportUnsaved(modified);
  const showsEnded = ended && !failure && !saveFailure;
  const hasIcon = !failure && !saveFailure && !ended && status !== "error";
  return (
    <span
      data-testid="editor-status"
      data-status={status}
      data-modified={modified}
      data-connected={connected}
      className={`flex ${hasIcon || showsEnded ? "shrink-0" : "min-w-0"} items-center gap-1.5 text-xs ${saveFailure || !connected || ended ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`}
    >
      {!connected && !ended && <WifiOff size={12} />}
      {connected && !ended && (status === "loading" || saving) && (
        <LoaderCircle size={12} className="animate-spin" />
      )}
      {connected && !ended && status === "ready" && readOnly && <Eye size={12} />}
      {hasIcon && connected && status === "ready" && !readOnly && !saving && !modified && <Check size={12} />}
      {hasIcon && connected && status === "ready" && !readOnly && !saving && modified && (
        <Dot size={20} className="-m-1 sm:hidden" />
      )}
      {/* On a phone the icon says it where there is one; the words stay for screen readers. */}
      <span className={hasIcon ? "sr-only sm:not-sr-only" : "truncate"}>
        {showsEnded ? (
          <EndedText readOnly={readOnly} />
        ) : (
          statusText({
            status,
            readOnly,
            modified,
            saving,
            connected,
            restarting: Boolean(document.restarting),
            failure: failure ?? saveFailure,
          })
        )}
      </span>
    </span>
  );
};
