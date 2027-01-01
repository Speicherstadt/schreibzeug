import { type CoreState, hasUnsavedChanges, type Participant } from "@schreibzeug/editor-core";
import { Check, Dot, Eye, LoaderCircle, TriangleAlert, WifiOff } from "lucide-react";
import { useEffect } from "react";
import { useReportUnsaved } from "../embed/bridge";
import { m } from "../paraglide/messages";

type Status = "loading" | "ready" | "error";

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
  /** Der Server hat angekündigt, dass er neu startet (use-server-closing.ts). */
  restarting?: boolean;
  /** Der Editor nimmt nichts mehr an, bis die Seite neu geladen ist (editor-core `ended`). */
  ended?: boolean;
  /** The engine failed: nothing is edited or saved here until the file is opened again. */
  failed: boolean;
  /** Bilder aus eingefügtem Inhalt sind noch unterwegs; so lange nimmt das Dokument nichts an. */
  pasting: boolean;
  /** Wer die Datei sonst noch offen hat (participants.tsx). */
  participants?: readonly Participant[];
};

/** Getrennt oder ausgefallen hat die Engine nur noch ihren letzten Stand und erfährt nicht, wer seitdem ging. */
const knownParticipants = ({ document, participants }: CoreState) =>
  document.connected && !document.ended && !document.failed ? participants : [];

/** An engine editor's state as the header shows it. */
export const documentStatusOf = (
  state: CoreState,
  { finished, restarting }: { finished: boolean; restarting: boolean },
): DocumentStatus => ({
  status: state.status,
  modified: !finished && hasUnsavedChanges(state),
  connected: state.document.connected,
  restarting,
  ended: state.document.ended,
  failed: state.document.failed,
  pasting: state.document.pasting,
  participants: knownParticipants(state),
});

export type SaveStatusProps = {
  document: DocumentStatus;
  /** Why the editor could not open, if it could not. */
  failure: string | null;
  saving: boolean;
  saveFailure: string | null;
  readOnly: boolean;
  /** Die Person darf die Datei nicht mehr öffnen. */
  noAccess?: boolean | undefined;
};

/** Was davon gilt, für die Statuszeile und die Ansage darunter gleich. */
const factsOf = (props: SaveStatusProps) => {
  const { document, failure, saving, saveFailure, readOnly } = props;
  const { connected, failed } = document;
  const status: Status = failure ? "error" : document.status;
  // What a viewer sees may not be stored yet, but that is for the editors to save.
  const modified = !readOnly && document.modified;
  // Vor dem Speicherfehler: Ohne Zugriff scheitert auch der letzte Versuch, sein Grund wäre nur „existiert nicht“.
  const noAccess = Boolean(props.noAccess) && !failed && !failure;
  // Erst speichert der Editor, was noch offen ist; vorher rät die Zeile nicht zum Neuladen. Eine
  // ausgefallene Engine trennt sich auch, dann zählt der Ausfall: Gespeichert wird nichts mehr.
  const over = Boolean(document.ended) && !failed && !saving && !modified && !failure && !saveFailure;
  const ended = over && !noAccess;
  // Endgültig getrennt verbindet sich nichts mehr neu, auch wenn noch etwas offen ist.
  const reconnecting = !connected && !document.ended;
  const restarting = Boolean(document.restarting);
  return {
    status,
    readOnly,
    modified,
    saving,
    connected,
    reconnecting,
    restarting,
    failed,
    noAccess,
    ended,
    unsaved: saveFailure !== null,
  };
};

type StatusFacts = ReturnType<typeof factsOf>;

/** Kurz, damit neben dem Dateinamen Platz bleibt; warum etwas scheiterte, sagt `SaveNotice`. */
const statusText = (facts: StatusFacts): string => {
  if (facts.failed) return m.save_status_engine_failed();
  if (facts.status === "error") return m.save_status_open_failed();
  if (facts.saving) return m.save_status_saving();
  if (facts.status === "loading") return m.save_status_opening();
  // Vor dem Speicherfehler, den nennt `SaveNotice`: Getrennt speichert der Editor nicht von selbst.
  if (facts.reconnecting)
    return facts.restarting ? m.save_status_restarting_short() : m.save_status_reconnecting_short();
  if (facts.unsaved) return m.save_status_not_saved();
  if (facts.readOnly) return m.save_status_read_only();
  return facts.modified ? m.save_status_unsaved() : m.save_status_saved();
};

const StatusIcon = ({ facts }: { facts: StatusFacts }) => {
  const { status, readOnly, modified, saving, reconnecting, failed, unsaved } = facts;
  if (failed || status === "error") return <TriangleAlert size={12} />;
  if (saving) return <LoaderCircle size={12} className="animate-spin" />;
  if (status === "loading") return <LoaderCircle size={12} className="animate-spin" />;
  if (reconnecting) return <WifiOff size={12} />;
  if (unsaved) return <TriangleAlert size={12} />;
  if (readOnly) return <Eye size={12} />;
  return modified ? <Dot size={20} className="-m-1 sm:hidden" /> : <Check size={12} />;
};

/** What happens to the file: opening, saving, saved, connection lost or ended, engine failed, or only looking. */
export const SaveStatus = (props: SaveStatusProps) => {
  const facts = factsOf(props);
  const { status, modified, connected, ended, noAccess } = facts;
  const over = ended || noAccess;
  useLeaveWarning(modified);
  useReportUnsaved(modified);
  const danger =
    facts.failed || status === "error" || over || (!facts.saving && (facts.unsaved || !connected));
  return (
    <span
      data-testid="editor-status"
      data-status={status}
      data-modified={modified}
      data-connected={connected}
      className={`flex shrink-0 items-center gap-1.5 text-xs ${danger ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`}
    >
      {over ? (
        // Auch am Handy als Text: Hier geht es nicht mehr weiter.
        <span>{noAccess ? m.save_status_no_access() : m.save_status_ended()}</span>
      ) : (
        <>
          <StatusIcon facts={facts} />
          {/* On a phone the icon says it; the words stay for screen readers. */}
          <span className="sr-only sm:not-sr-only">{statusText(facts)}</span>
        </>
      )}
    </span>
  );
};

/**
 * Warum die Datei nicht offen oder nicht gespeichert ist und dass sie neu geladen werden muss, ganz zu
 * lesen, in einer Zeile unter der Kopfzeile. Sie steht immer da, auch leer, sonst sagt ein Screenreader den
 * Text nicht an; eine unterbrochene Verbindung sagt sie nur ihm. Was gelingt, sagt sie nicht: Der Editor
 * speichert von selbst, ein paar Sekunden nach jeder Änderung.
 */
export const SaveNotice = (props: SaveStatusProps) => {
  const { failed, reconnecting, restarting, ended, noAccess, modified, readOnly } = factsOf(props);
  const reconnectingWhy = restarting ? m.save_status_restarting() : m.save_status_reconnecting();
  const endedWhy = readOnly ? m.save_status_ended_viewing() : m.save_status_ended_editing();
  const noAccessWhy = modified ? m.save_status_no_access_unsaved() : m.save_status_no_access_why();
  const over = noAccess ? noAccessWhy : ended ? `${m.save_status_ended()}${endedWhy}` : null;
  const shown = over ?? props.failure ?? props.saveFailure;
  return (
    <p
      role="status"
      data-testid="save-notice"
      className={shown && !failed ? "m-0 text-sm text-[var(--danger)] [overflow-wrap:anywhere]" : "sr-only"}
    >
      {!failed && shown}
      {!failed && over === null && reconnecting && (
        <span className="sr-only">{`${shown ? " " : ""}${reconnectingWhy}`}</span>
      )}
    </p>
  );
};
