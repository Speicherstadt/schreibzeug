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

const refused = (text: string): AgentOutcome => ({ ok: false, text });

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

/**
 * Nimmt Aufträge über eine Verbindung an und beantwortet sie, bis sie abreißt oder `ended` sie beendet.
 * `onClose` hört, mit welchem Code sie endete und ob sie je stand.
 */
const serve = (
  { url, consent, decisions, answered, inTurn, execute }: AgentJobs,
  ended: AbortSignal,
  onClose: (code: number, wasOpen: boolean) => void,
): void => {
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
      reply(id, mayRun ? await execute(command) : refused(consent() === "declined" ? DECLINED : STOPPED));
    });
  };
  // Ohne Verbindung hört der Assistent, dass der Tab weg ist; was noch wartet, liefe ohne sein Wissen.
  const withdrawAll = () => {
    for (const id of [...notBegun.keys()]) withdraw(id);
  };
  const end = () => {
    withdrawAll();
    socket.close();
  };
  ended.addEventListener("abort", end);
  const closed =
    (wasOpen: boolean) =>
    ({ code }: { code: number }) => {
      withdrawAll();
      ended.removeEventListener("abort", end);
      onClose(code, wasOpen);
    };
  socket.onclose = closed(false);
  socket.onopen = () => {
    socket.onclose = closed(true);
  };
};

/** Mit 44xx schickt der Server den Tab endgültig weg (apps/server/src/collab/limits.ts SOCKET_CLOSE). */
const isFinal = (code: number) => code >= 4400 && code < 4500;

/** Die Pause vor dem nächsten Versuch: 0,5 s, dann jedes Mal doppelt so lang, höchstens 30 s. */
const pauseBefore = (attempt: number) => Math.min(500 * 2 ** attempt, 30_000);

/**
 * Nimmt Aufträge für das offene Dokument an und verbindet sich nach einer Unterbrechung neu, bis der
 * Server den Tab wegschickt oder das Zurückgegebene es beendet.
 */
export const takeJobs = (jobs: AgentJobs): (() => void) => {
  const ended = new AbortController();
  const connect = (attempt: number) => {
    if (ended.signal.aborted) return;
    serve(jobs, ended.signal, (code, wasOpen) => {
      if (ended.signal.aborted || isFinal(code)) return;
      const failed = wasOpen ? 0 : attempt;
      setTimeout(() => connect(failed + 1), pauseBefore(failed));
    });
  };
  connect(0);
  return () => ended.abort();
};
