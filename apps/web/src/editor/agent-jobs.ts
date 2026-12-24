import type { AgentOutcome } from "@schreibzeug/editor-core";
import { type AgentCommand, agentRequestSchema } from "@schreibzeug/files-api";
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
  /** Fragt sie, wenn nötig, und endet mit ihrer Antwort oder wenn der Auftrag zurückgenommen ist. */
  answered: (withdrawal: AbortSignal) => Promise<void>;
  /** Lässt etwas laufen, sobald alles davor fertig ist. */
  inTurn: (run: () => Promise<void>) => void;
  execute: (command: AgentCommand) => Promise<AgentOutcome>;
};

/** Nimmt Aufträge über eine Verbindung an und beantwortet sie; gibt zurück, was das beendet. */
const serve = (
  { url, consent, answered, inTurn, execute }: AgentJobs,
  onOpen: () => void,
  onClose: (code: number) => void,
): (() => void) => {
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
    // Reading the outline changes nothing; it needs no consent.
    const needsConsent = command.type !== "outline";
    if (needsConsent) await answered(withdrawal.signal);
    inTurn(async () => {
      if (!notBegun.delete(id)) return;
      const mayRun = !needsConsent || consent() === "allowed";
      reply(id, mayRun ? await execute(command) : refused(consent() === "stopped" ? STOPPED : DECLINED));
    });
  };
  // Ohne Verbindung hört der Assistent, dass der Tab weg ist; was noch wartet, liefe ohne sein Wissen.
  const withdrawAll = () => {
    for (const id of [...notBegun.keys()]) withdraw(id);
  };
  socket.onopen = onOpen;
  socket.onclose = ({ code }) => {
    withdrawAll();
    onClose(code);
  };
  return () => {
    withdrawAll();
    socket.close();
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
  const link = { attempt: 0, isEnded: false, end: () => {} };
  const connect = () => {
    link.end = serve(
      jobs,
      () => {
        link.attempt = 0;
      },
      (code) => {
        if (link.isEnded || isFinal(code)) return;
        const timer = setTimeout(connect, pauseBefore(link.attempt));
        link.attempt += 1;
        link.end = () => clearTimeout(timer);
      },
    );
  };
  connect();
  return () => {
    link.isEnded = true;
    link.end();
  };
};
