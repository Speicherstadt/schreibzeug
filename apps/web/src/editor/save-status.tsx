import { type CoreState, hasUnsavedChanges } from "@schreibzeug/editor-core";
import { Check, Dot, Eye, LoaderCircle, TriangleAlert, WifiOff } from "lucide-react";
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
  failed: boolean;
  failure: string | null;
};

const statusText = (facts: StatusFacts): string => {
  const { status, readOnly, modified, saving, connected, failed, failure } = facts;
  if (failed) return m.save_status_engine_failed();
  if (failure) return failure;
  if (status === "loading") return m.save_status_opening();
  if (status === "error") return m.save_status_open_failed();
  if (!connected) return m.save_status_reconnecting();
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
  /** Der Editor nimmt nichts mehr an, bis die Seite neu geladen ist (editor-core `ended`). */
  ended?: boolean;
  /** The engine failed: nothing is edited or saved here until the file is opened again. */
  failed: boolean;
  /** Bilder aus eingefügtem Inhalt sind noch unterwegs; so lange nimmt das Dokument nichts an. */
  pasting: boolean;
  /** Getipptes wartet, weil jemand anderes den Absatz bearbeitet (editor-core `textWaiting`). */
  textWaiting: boolean;
  /** Getippter Text, der nicht mehr ins Dokument kam (editor-core `textLeftOut`). */
  textLeftOut: readonly string[];
};

/** An engine editor's state as the header shows it. */
export const documentStatusOf = (state: CoreState, { finished }: { finished: boolean }): DocumentStatus => ({
  status: state.status,
  modified: !finished && hasUnsavedChanges(state),
  connected: state.document.connected,
  ended: state.document.ended,
  failed: state.document.failed,
  pasting: state.document.pasting,
  textWaiting: state.document.textWaiting,
  textLeftOut: state.document.textLeftOut,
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

/** What happens to the file: opening, saving, saved, connection lost or ended, engine failed, or only looking. */
export const SaveStatus = ({ document, failure, saving, saveFailure, readOnly }: SaveStatusProps) => {
  const status: Status = failure ? "error" : document.status;
  const { connected, failed } = document;
  const working = connected && !failed;
  // What a viewer sees may not be stored yet, but that is for the editors to save.
  const modified = !readOnly && document.modified;
  // Erst speichert der Editor, was noch offen ist; vorher rät die Zeile nicht zum Neuladen. Eine
  // ausgefallene Engine trennt sich auch, dann zählt der Ausfall: Gespeichert wird nichts mehr.
  const ended = Boolean(document.ended) && !failed && !saving && !modified;
  const going = working && !ended;
  // Text, der nicht ins Dokument kam, steht nur noch in diesem Tab (left-out-text.tsx).
  const isUnsafe = modified || document.textLeftOut.length > 0;
  useLeaveWarning(isUnsafe);
  useReportUnsaved(isUnsafe);
  const showsEnded = ended && !failure && !saveFailure;
  const hasIcon = failed || (!failure && !saveFailure && !ended && status !== "error");
  return (
    <span
      data-testid="editor-status"
      data-status={status}
      data-modified={modified}
      data-connected={connected}
      className={`flex ${hasIcon || showsEnded ? "shrink-0" : "min-w-0"} items-center gap-1.5 text-xs ${saveFailure || !working || ended ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`}
    >
      {failed && <TriangleAlert size={12} />}
      {!connected && !failed && !ended && <WifiOff size={12} />}
      {going && (status === "loading" || saving) && <LoaderCircle size={12} className="animate-spin" />}
      {going && status === "ready" && readOnly && <Eye size={12} />}
      {going && status === "ready" && !readOnly && !saving && !modified && !saveFailure && (
        <Check size={12} />
      )}
      {going && status === "ready" && !readOnly && !saving && modified && !saveFailure && (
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
            failed,
            failure: failure ?? saveFailure,
          })
        )}
      </span>
    </span>
  );
};
