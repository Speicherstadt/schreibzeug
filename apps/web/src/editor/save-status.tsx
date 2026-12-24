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

const statusText = ({
  status,
  readOnly,
  modified,
  saving,
  connected,
  failed,
  failure,
}: StatusFacts): string => {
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
  /** The engine failed: nothing is edited or saved here until the file is opened again. */
  failed: boolean;
  /** Bilder aus eingefügtem Inhalt sind noch unterwegs; so lange nimmt das Dokument nichts an. */
  pasting: boolean;
};

/** An engine editor's state as the header shows it. */
export const documentStatusOf = (state: CoreState): DocumentStatus => ({
  status: state.status,
  modified: hasUnsavedChanges(state),
  connected: state.document.connected,
  failed: state.document.failed,
  pasting: state.document.pasting,
});

export type SaveStatusProps = {
  document: DocumentStatus;
  /** Why the editor could not open, if it could not. */
  failure: string | null;
  saving: boolean;
  saveFailure: string | null;
  readOnly: boolean;
};

/** What happens to the file: opening, saving, saved, connection lost, engine failed, or only looking. */
export const SaveStatus = ({ document, failure, saving, saveFailure, readOnly }: SaveStatusProps) => {
  const status: Status = failure ? "error" : document.status;
  const { connected, failed } = document;
  const working = connected && !failed;
  // What a viewer sees may not be stored yet, but that is for the editors to save.
  const modified = !readOnly && document.modified;
  useLeaveWarning(modified);
  useReportUnsaved(modified);
  const hasIcon = failed || (!failure && !saveFailure && status !== "error");
  return (
    <span
      data-testid="editor-status"
      data-status={status}
      data-modified={modified}
      data-connected={connected}
      className={`flex ${hasIcon ? "shrink-0" : "min-w-0"} items-center gap-1.5 text-xs ${saveFailure || !working ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`}
    >
      {failed && <TriangleAlert size={12} />}
      {!connected && !failed && <WifiOff size={12} />}
      {working && (status === "loading" || saving) && <LoaderCircle size={12} className="animate-spin" />}
      {working && status === "ready" && readOnly && <Eye size={12} />}
      {working && status === "ready" && !readOnly && !saving && !modified && !saveFailure && (
        <Check size={12} />
      )}
      {working && status === "ready" && !readOnly && !saving && modified && !saveFailure && (
        <Dot size={20} className="-m-1 sm:hidden" />
      )}
      {/* On a phone the icon says it where there is one; the words stay for screen readers. */}
      <span className={hasIcon ? "sr-only sm:not-sr-only" : "truncate"}>
        {statusText({
          status,
          readOnly,
          modified,
          saving,
          connected,
          failed,
          failure: failure ?? saveFailure,
        })}
      </span>
    </span>
  );
};
