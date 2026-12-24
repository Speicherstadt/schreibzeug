import type { AgentOutcome } from "@schreibzeug/editor-core";
import { AGENT_JOB_TIMEOUT_MS, type AgentCommand, agentRequestSchema } from "@schreibzeug/files-api";
import type { Consent } from "./use-agent-consent";

// Antworten an den Assistenten sind Daten für den MCP-Client, keine Texte der Oberfläche.
// i18n-ignore: Antwort an den Assistenten
const STOPPED = "Die Person hat Claude in diesem Dokument angehalten.";
// i18n-ignore: Antwort an den Assistenten
const DECLINED = "Die Person hat das Bearbeiten durch Claude in diesem Dokument abgelehnt.";
const NOT_ANSWERED =
  // i18n-ignore: Antwort an den Assistenten
  "Die Person hat dem Bearbeiten noch nicht zugestimmt; nichts geändert. Frag sie, bevor du es noch einmal versuchst.";
// i18n-ignore: Antwort an den Assistenten
const NO_TURN = "Der Auftrag kam nicht rechtzeitig an die Reihe; nichts geändert.";
/** So lange wartet der Assistent auf ein Ergebnis; das SDK gibt nach 60 s selbst auf, ohne es zu erfahren. */
const ANSWER_MS = 30_000;
const STILL_RUNNING =
  // i18n-ignore: Antwort an den Assistenten
  "Der Auftrag ist noch nicht fertig und läuft weiter, sein Ergebnis ist offen: Sieh im Dokument nach, bei einem PDF im Ordner daneben, bevor du ihn wiederholst.";

const refused = (text: string): AgentOutcome => ({ ok: false, text });

const stillRunningAfter = (ms: number): Promise<AgentOutcome> =>
  new Promise((resolve) => setTimeout(() => resolve(refused(STILL_RUNNING)), ms));

type AgentJobs = {
  url: string;
  /** Was die Person dem Assistenten gerade erlaubt. */
  consent: () => Consent;
  /** Wie oft sie sich bisher entschieden hat: Ein Auftrag läuft nur, wenn seitdem nichts dazukam. */
  decisions: () => number;
  /** Fragt sie, wenn nötig, und endet mit ihrer Antwort oder wenn der Auftrag zurückgenommen ist. */
  answered: (withdrawal: AbortSignal) => Promise<void>;
  /** Lässt etwas laufen, sobald alles davor fertig ist. */
  inTurn: (run: () => Promise<void>) => void;
  execute: (command: AgentCommand) => Promise<AgentOutcome>;
};

/** Nimmt Aufträge über den WebSocket des Tabs an und beantwortet sie; gibt zurück, was das beendet. */
export const takeJobs = ({ url, consent, decisions, answered, inTurn, execute }: AgentJobs): (() => void) => {
  const socket = new WebSocket(url);
  /** Aufträge, die noch nicht begonnen haben, mit dem, was sie zurücknimmt. */
  const notBegun = new Map<string, AbortController>();
  const reply = (id: string, { ok, text }: AgentOutcome) =>
    socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: "result", id, ok, text }));
  const withdraw = (id: string) => {
    const job = notBegun.get(id);
    if (!job) return;
    reply(id, refused(consent() === "asking" ? NOT_ANSWERED : NO_TURN));
    notBegun.delete(id);
    job.abort();
  };
  socket.onmessage = async (event) => {
    const parsed = agentRequestSchema.safeParse(JSON.parse(String(event.data)));
    if (!parsed.success) return;
    const request = parsed.data;
    if (request.type === "withdraw") return withdraw(request.id);
    const { id, command } = request;
    const withdrawal = new AbortController();
    notBegun.set(id, withdrawal);
    // Reißt das Netz unbemerkt ab, kommt weder `withdraw` noch das Ende der Verbindung an. Hat der
    // Auftrag schon begonnen, tut das nichts mehr.
    setTimeout(() => withdraw(id), AGENT_JOB_TIMEOUT_MS);
    // Reading the outline changes nothing; it needs no consent.
    const needsConsent = command.type !== "outline";
    if (needsConsent) await answered(withdrawal.signal);
    const decision = decisions();
    inTurn(async () => {
      if (!notBegun.delete(id)) return;
      const mayRun = !needsConsent || (consent() === "allowed" && decisions() === decision);
      if (!mayRun) {
        reply(id, refused(consent() === "declined" ? DECLINED : STOPPED));
        return;
      }
      // Zuerst der Auftrag, dann die Uhr: Rechnet die Engine am Stück, steht hier alles still, und danach
      // zählt ihr Ergebnis, nicht die Zeit, die inzwischen vergangen ist.
      const done = execute(command);
      const overdue = stillRunningAfter(AGENT_JOB_TIMEOUT_MS);
      // Ein großes PDF braucht auch ohne Fehler länger, da gilt nur die Frist des Servers.
      const late = command.type === "exportPdf" ? overdue : stillRunningAfter(ANSWER_MS);
      reply(id, await Promise.race([done, late]));
      // Der nächste beginnt erst, wenn dieser fertig ist: Die Engine kann einen Auftrag verwerfen, der
      // währenddessen kommt. Antwortet sie nie, geht es nach der Frist weiter.
      await Promise.race([done, overdue]);
    });
  };
  // Ohne Verbindung hört der Assistent, dass der Tab weg ist; was noch wartet, liefe ohne sein Wissen.
  const withdrawAll = () => {
    for (const id of [...notBegun.keys()]) withdraw(id);
  };
  socket.onclose = withdrawAll;
  return () => {
    withdrawAll();
    socket.close();
  };
};
