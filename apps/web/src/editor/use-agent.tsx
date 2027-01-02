import {
  type AgentCommand,
  type AgentEngine,
  type AgentOutcome,
  type CoreState,
  type EditorKind,
  hasUnsavedChanges,
  type OpenedDocument,
  runAgentCommand,
  type SearchCommands,
} from "@schreibzeug/editor-core";
import type { AgentCommand as AgentJobCommand } from "@schreibzeug/files-api";
import { Bot } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useUser } from "../account/context";
import { useFiles } from "../api/context";
import { reasonOf } from "../lib/reason";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { takeJobs } from "./agent-jobs";
import { useAgentConsent } from "./use-agent-consent";

export type AgentDeps = {
  fileId: string | undefined;
  editor:
    | (Pick<OpenedDocument<CoreState>, "runBuilder" | "exportPdf"> & {
        store: { get: () => CoreState };
        search?: SearchCommands | null;
        lockCells?: AgentEngine["lockCells"];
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
  text: "Der Tab hat gerade keine Verbindung zum Server und nimmt so lange keine Änderungen an; nichts geändert. Versuch es einmal später; bleibt es dabei, muss die Person die Seite neu laden.",
};

/**
 * Was der Auftrag ergab, wenn das Speichern danach scheiterte: Der Assistent soll es wissen und den
 * Auftrag nicht wiederholen. Der Editor speichert von selbst, sobald es geht (use-document-save.ts).
 */
const notStored = ({ text }: AgentOutcome): AgentOutcome => ({
  ok: false,
  // i18n-ignore: a reply to the agent (data, see below)
  text: `${text} Das Speichern ist aber gescheitert: Offene Änderungen stehen im Dokument, sind aber noch nicht gespeichert. Wiederhole den Auftrag nicht; der Editor speichert sie von selbst, sobald es geht. Den Grund sieht die Person unter der Kopfzeile.`,
});

/** Lässt Aufträge nacheinander laufen und sagt, ob gerade einer läuft. */
const useJobTurns = () => {
  const [working, setWorking] = useState(false);
  /** Endet mit dem letzten Auftrag: Während einer noch läuft, kann die Engine den nächsten verwerfen. */
  const last = useRef<Promise<void>>(Promise.resolve());
  /** Wie viele Aufträge laufen oder warten. */
  const left = useRef(0);
  const inTurn = useCallback((run: () => Promise<void>) => {
    left.current += 1;
    // Nicht mit dem Auftrag selbst: Endet er nie, geht es nach seiner Frist ohne ihn weiter, und endet er
    // doch noch, läuft vielleicht schon der nächste.
    last.current = last.current.then(run).then(() => {
      left.current -= 1;
      if (left.current === 0) setWorking(false);
    });
  }, []);
  return { working, setWorking, inTurn };
};

/**
 * An assistant's jobs for the open document (plan "MCP-Server", phase 4): the tab takes them over
 * its own WebSocket (apps/server src/agent), asks the person once per document and tab, shows a
 * bar while the assistant may work with a button to stop it, runs each job in the engine
 * (editor-core agent.ts) and saves the result as a new version. Only a document open for editing
 * on a Schreibzeug server takes jobs.
 */
export const useAgent = ({ fileId, editor, kind, state, readOnly, save, onCreateFile, name }: AgentDeps) => {
  const { agentUrl, info } = useFiles();
  // Wer das Dokument geöffnet hat: Nur für diese Person gilt, was sie dem Assistenten hier erlaubt.
  const { current: person } = useRef(useUser().id);
  const { consent, consentRef, decisions, question, decide, answer, answered } = useAgentConsent();
  const textId = useId();
  const { working, setWorking, inTurn } = useJobTurns();
  const ready =
    editor !== null &&
    state.status === "ready" &&
    !readOnly &&
    fileId !== undefined &&
    info.mode === "server";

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
        { runBuilder: editor.runBuilder, search: editor.search, lockCells: editor.lockCells },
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

  useEffect(() => {
    if (!ready || !fileId) return;
    return takeJobs({
      url: agentUrl(fileId, person),
      consent: () => consentRef.current,
      decisions: () => decisions.current,
      answered,
      inTurn,
      execute: async (command) => {
        setWorking(true);
        try {
          return await executeRef.current(command);
        } catch (error) {
          return { ok: false, text: reasonOf(error) };
        }
      },
    });
  }, [ready, fileId, person, agentUrl, answered, consentRef, decisions, inTurn, setWorking]);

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
      key={question}
      open={consent === "asking" && !readOnly}
      title={m.use_agent_consent_title()}
      describedBy={textId}
      uninvited
      onClose={() => answer("declined")}
    >
      <p id={textId} className="m-0 text-sm">
        {m.use_agent_consent_text({ name })}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => answer("declined")}>
          {m.use_agent_decline()}
        </Button>
        <Button variant="primary" onClick={() => answer("allowed")}>
          {m.use_agent_allow()}
        </Button>
      </div>
    </Dialog>
  );

  return { bar, dialog };
};
