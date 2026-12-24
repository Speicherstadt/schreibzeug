import {
  type AgentCommand,
  type AgentOutcome,
  type CoreState,
  type EditorKind,
  hasUnsavedChanges,
  type OpenedDocument,
  runAgentCommand,
  type SearchCommands,
} from "@schreibzeug/editor-core";
import { type AgentCommand as AgentJobCommand, agentJobSchema } from "@schreibzeug/files-api";
import { Bot } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** Whether the person let an assistant work in this document, in this tab. */
type Consent = "unasked" | "asking" | "allowed" | "stopped" | "declined";

export type AgentDeps = {
  fileId: string | undefined;
  editor:
    | (Pick<OpenedDocument<CoreState>, "runBuilder" | "exportPdf"> & {
        store: { get: () => CoreState };
        search?: SearchCommands | null;
      })
    | null;
  kind: EditorKind;
  state: Pick<CoreState, "status">;
  readOnly: boolean;
  /** Saves the document as a new version, as the save button does; resolves with whether it was stored. */
  save: () => Promise<boolean>;
  /** Stores a new file beside the document (a PDF made from it); resolves with its name. */
  onCreateFile?: ((name: string, bytes: Uint8Array, type: string) => Promise<string>) | undefined;
  name: string;
};

const baseName = (name: string) => (name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name);

const NOT_CONNECTED: AgentOutcome = {
  ok: false,
  // i18n-ignore: Antwort an den Assistenten
  text: "Der Tab hat gerade keine Verbindung zum Server und nimmt so lange keine Änderungen an; nichts geändert. Versuch es gleich noch einmal.",
};

/** Warum der Assistent nichts ändern darf. */
const notAllowed = (consent: Consent): AgentOutcome => ({
  ok: false,
  text:
    // i18n-ignore: replies to the agent (data, see below)
    consent === "stopped"
      ? "Die Person hat Claude in diesem Dokument angehalten."
      : // i18n-ignore: a reply to the agent (data, see below)
        "Die Person hat das Bearbeiten durch Claude in diesem Dokument abgelehnt.",
});

/**
 * Was der Auftrag ergab, wenn das Speichern danach scheiterte: Der Assistent soll es wissen und den
 * Auftrag nicht wiederholen. Der Editor speichert von selbst, sobald es geht (use-document-save.ts).
 */
const notStored = ({ text }: AgentOutcome): AgentOutcome => ({
  ok: false,
  // i18n-ignore: a reply to the agent (data, see below)
  text: `${text} Das Speichern ist aber gescheitert: Offene Änderungen stehen im Dokument, sind aber noch nicht gespeichert. Wiederhole den Auftrag nicht; der Editor speichert sie von selbst, sobald es geht. Den Grund sieht die Person in der Statuszeile.`,
});

/**
 * An assistant's jobs for the open document (plan "MCP-Server", phase 4): the tab takes them over
 * its own WebSocket (apps/server src/agent), asks the person once per document and tab, shows a
 * bar while the assistant may work with a button to stop it, runs each job in the engine
 * (editor-core agent.ts) and saves the result as a new version. Only a document open for editing
 * on a Schreibzeug server takes jobs.
 */
export const useAgent = ({ fileId, editor, kind, state, readOnly, save, onCreateFile, name }: AgentDeps) => {
  const { agentUrl, info } = useFiles();
  const [consent, setConsent] = useState<Consent>("unasked");
  const [working, setWorking] = useState(false);
  const consentRef = useRef<Consent>("unasked");
  /** Zählt die Entscheidungen: Was vor „Anhalten“ oder währenddessen kam, läuft auch nach „Wieder zulassen“ nicht. */
  const decisions = useRef(0);
  const waiting = useRef<(() => void)[]>([]);
  /** Endet mit dem letzten Auftrag: Während einer noch läuft, kann die Engine den nächsten verwerfen. */
  const lastJob = useRef<Promise<void>>(Promise.resolve());
  const ready =
    editor !== null &&
    state.status === "ready" &&
    !readOnly &&
    fileId !== undefined &&
    info.mode === "server";

  const decide = useCallback((next: Consent) => {
    consentRef.current = next;
    decisions.current += 1;
    setConsent(next);
    if (next === "allowed" || next === "declined") {
      for (const goOn of waiting.current.splice(0)) goOn();
    }
  }, []);

  /** Fragt die Person beim ersten Mal und wartet auf ihre Antwort, die dann in `consentRef` steht. */
  const answered = useCallback(async (): Promise<void> => {
    if (consentRef.current === "unasked") decide("asking");
    if (consentRef.current === "asking") await new Promise<void>((resolve) => waiting.current.push(resolve));
  }, [decide]);

  const execute = useCallback(
    async (command: AgentJobCommand): Promise<AgentOutcome> => {
      // i18n-ignore: replies to the agent are data for the MCP client, not interface texts
      if (!editor || readOnly) return { ok: false, text: "Der Editor ist nicht bereit." };
      if (command.type === "exportPdf") {
        if (!editor.exportPdf || !onCreateFile)
          // i18n-ignore: a reply to the agent (data, see above)
          return { ok: false, text: "Dieses Dokument lässt sich hier nicht als PDF ablegen." };
        const pdf = await editor.exportPdf(command.pdfa);
        const stored = await onCreateFile(`${baseName(name)}.pdf`, pdf, "application/pdf");
        // i18n-ignore: a reply to the agent (data, see above)
        return { ok: true, text: `Als „${stored}“ abgelegt.` };
      }
      // Ohne Verbindung nimmt die Engine jede Änderung zurück, die Tabelle ohne es zu sagen
      // (cell/model/History.js EndTransaction, cell/api.js _onEndBuilderScript).
      if (command.type !== "outline" && !editor.store.get().document.connected) return NOT_CONNECTED;
      const outcome = await runAgentCommand(
        { runBuilder: editor.runBuilder, search: editor.search },
        kind,
        command as AgentCommand,
      );
      if (!outcome.ok || command.type === "outline") return outcome;
      // Änderte der Auftrag nichts und ist auch sonst nichts offen, fehlt auf dem Server nichts.
      if (outcome.unchanged && !hasUnsavedChanges(editor.store.get())) return outcome;
      // A change is stored right away, so it is a version of its own the person can go back to.
      return (await save()) ? outcome : notStored(outcome);
    },
    [editor, kind, name, onCreateFile, readOnly, save],
  );

  // The socket stays while the document is open; the job runs with what is current then.
  const executeRef = useRef(execute);
  executeRef.current = execute;

  const perform = useCallback(async (command: AgentJobCommand, decision: number): Promise<AgentOutcome> => {
    // Reading the outline changes nothing; it needs no consent.
    if (command.type !== "outline") {
      if (consentRef.current !== "allowed") return notAllowed(consentRef.current);
      if (decisions.current !== decision) return notAllowed("stopped");
    }
    setWorking(true);
    try {
      return await executeRef.current(command);
    } catch (error) {
      return { ok: false, text: error instanceof Error ? error.message : String(error) };
    } finally {
      setWorking(false);
    }
  }, []);

  useEffect(() => {
    if (!ready || !fileId) return;
    const socket = new WebSocket(agentUrl(fileId));
    socket.onmessage = async (event) => {
      const parsed = agentJobSchema.safeParse(JSON.parse(String(event.data)));
      if (!parsed.success) return;
      const { id, command } = parsed.data;
      if (command.type !== "outline") await answered();
      const decision = decisions.current;
      const job = lastJob.current.then(() => perform(command, decision));
      lastJob.current = job.then(() => {});
      const { ok, text } = await job;
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "result", id, ok, text }));
    };
    return () => socket.close();
  }, [ready, fileId, agentUrl, answered, perform]);

  // Ist die Engine ausgefallen (readOnly), gibt es nichts mehr zu erlauben oder anzuhalten.
  const bar =
    !readOnly && (consent === "allowed" || consent === "stopped") ? (
      <section
        // i18n-ignore: the assistant's name
        aria-label="Claude"
        className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--muted)] px-4 py-1.5 text-xs"
      >
        <Bot size={14} aria-hidden />
        <span role="status">
          {consent === "stopped"
            ? m.use_agent_stopped()
            : working
              ? m.use_agent_working()
              : m.use_agent_allowed()}
        </span>
        <Button
          variant="ghost"
          className="ml-auto"
          onClick={() => decide(consent === "stopped" ? "allowed" : "stopped")}
        >
          {consent === "stopped" ? m.use_agent_resume() : m.use_agent_stop()}
        </Button>
      </section>
    ) : null;

  const dialog = (
    <Dialog
      open={consent === "asking" && !readOnly}
      title={m.use_agent_consent_title()}
      onClose={() => {
        // The dialog also closes after a choice; only closing it while asking declines.
        if (consentRef.current === "asking") decide("declined");
      }}
    >
      <p className="m-0 text-sm">{m.use_agent_consent_text({ name })}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => decide("declined")}>
          {m.use_agent_decline()}
        </Button>
        <Button variant="primary" onClick={() => decide("allowed")}>
          {m.use_agent_allow()}
        </Button>
      </div>
    </Dialog>
  );

  return { bar, dialog };
};
