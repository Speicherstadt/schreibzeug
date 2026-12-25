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
/**
 * So lange darf ein Auftrag samt Speichern dauern, bis der Assistent etwas hört. Das SDK gibt 60 s nach
 * seiner Anfrage auf; der Rest bleibt für die Rückfrage und das Warten auf andere Aufträge.
 */
const ANSWER_MS = 50_000;
const STILL_RUNNING =
  // i18n-ignore: Antwort an den Assistenten
  "Der Auftrag ist noch nicht fertig und läuft weiter, sein Ergebnis ist offen. Ruf zuerst outline auf, das wartet auf ihn; die Werkzeuge read_… zeigen bis dahin den alten Stand. Wiederhole ihn nur, wenn die Änderung danach fehlt.";
const PDF_STILL_RUNNING =
  // i18n-ignore: Antwort an den Assistenten
  "Das PDF ist noch nicht fertig, sein Ergebnis ist offen: Sieh im Ordner nach, bevor du den Auftrag wiederholst.";
// i18n-ignore: Antwort an den Assistenten
const NO_OUTLINE = "Der Editor ist noch beschäftigt. Versuch es gleich noch einmal.";

const stillRunning = (type: AgentCommand["type"]): string => {
  if (type === "outline") return NO_OUTLINE;
  return type === "exportPdf" ? PDF_STILL_RUNNING : STILL_RUNNING;
};

const refused = (text: string): AgentOutcome => ({ ok: false, text });

const refusedAfter = (ms: number, text: string): Promise<AgentOutcome> =>
  new Promise((resolve) => setTimeout(() => resolve(refused(text)), ms));

type AgentJobs = {
  url: string;
  /** Was die Person dem Assistenten gerade erlaubt. */
  consent: () => Consent;
  /** Wie oft sie sich bisher entschieden hat: Ein Auftrag läuft nur, wenn seitdem nichts dazukam. */
  decisions: () => number;
  /** Fragt sie, wenn nötig, und endet mit ihrer Antwort oder wenn der Auftrag zurückgenommen ist. */
  answered: (withdrawal: AbortSignal, deadline: number) => Promise<void>;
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
    // Schläft der Rechner, steht der Zeitgeber still; die Uhr geht weiter.
    const deadline = Date.now() + AGENT_JOB_TIMEOUT_MS;
    // Reading the outline changes nothing; it needs no consent.
    const needsConsent = command.type !== "outline";
    if (needsConsent) await answered(withdrawal.signal, deadline);
    const decision = decisions();
    inTurn(async () => {
      if (Date.now() >= deadline) withdraw(id);
      if (!notBegun.delete(id)) return;
      const mayRun = !needsConsent || (consent() === "allowed" && decisions() === decision);
      if (!mayRun) {
        reply(id, refused(consent() === "declined" ? DECLINED : STOPPED));
        return;
      }
      // Zuerst der Auftrag, dann die Uhr: Rechnet sein Skript am Stück, steht hier alles still, und danach
      // zählt sein Ergebnis, nicht die Zeit, die inzwischen vergangen ist.
      const done = execute(command);
      const overdue = refusedAfter(AGENT_JOB_TIMEOUT_MS, stillRunning(command.type));
      // Ein großes PDF braucht auch ohne Fehler länger, da gilt nur die Frist des Servers.
      const late =
        command.type === "exportPdf" ? overdue : refusedAfter(ANSWER_MS, stillRunning(command.type));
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
