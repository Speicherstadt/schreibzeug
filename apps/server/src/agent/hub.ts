import { randomUUID } from "node:crypto";
import {
  AGENT_JOB_TIMEOUT_MS,
  AGENT_NOT_OPEN,
  type AgentCommand,
  type AgentReply,
  type AgentRequest,
} from "@schreibzeug/files-api";
import { SOCKET_CLOSE } from "../collab/limits";
import { failWith, ok, type Result } from "../result";

/** Sends one job to one tab, or takes it back. */
export type SendJob = (request: AgentRequest) => void;

/** Closes a tab's socket. */
export type CloseTab = (code: number, reason: string) => void;

/** How a tab's socket closes, and the sign-in session it opened with: when that ends, so does the tab. */
export type TabSocket = { close?: CloseTab; session?: string };

type Tab = {
  userId: string;
  fileId: string;
  send: SendJob;
  close: CloseTab;
  session: string | undefined;
  since: number;
};
type Pending = {
  tabId: string;
  finish: (result: Result<string>) => void;
};

/** Wie lange ein Tab nach Ablauf noch hat, um einen schon begonnenen Auftrag fertig zu beantworten. */
const GRACE_MS = 5_000;

/** Was der Assistent hört, wenn offen ist, ob der Tab den Auftrag ausgeführt hat, und wie er es herausfindet. */
const outcomeOpen = (why: string, check: string) =>
  `${why} Ob er den Auftrag ausgeführt hat, ist offen. ${check} Ein PDF läge im Ordner daneben. Wiederhole ihn nur, wenn die Änderung danach fehlt.`;

// Die Werkzeuge read_… lesen die gespeicherte Datei; nur outline fragt den Tab und kommt dort nach dem Auftrag dran.
const NOT_IN_TIME = outcomeOpen(
  "Der Tab hat nicht rechtzeitig geantwortet.",
  "Ruf zuerst outline auf, das wartet auf ihn, und sieh dann mit read_… nach; bis dahin zeigt das den alten Stand.",
);

// Der begonnene Auftrag läuft im Tab weiter. Der Tab kommt von selbst zurück (agent-jobs.ts takeJobs), außer er
// ist geschlossen oder darf nicht mehr. Bis dahin geht outline an einen anderen offenen Tab oder sagt, dass das
// Dokument nicht offen ist.
const DISCONNECTED = outcomeOpen(
  "Der Tab mit dem Dokument ist nicht mehr verbunden.",
  "Meist verbindet er sich in höchstens einer halben Minute von selbst wieder. Ruf so lange outline auf, auch wenn es sagt, dass das Dokument nicht offen ist, oder die Änderung noch nicht zeigt: Ist der Tab zurück, wartet es auf den Auftrag; ein anderer offener Tab antwortet sofort und weiß nichts von ihm. Sieh erst danach mit read_… nach, vorher zeigt das den alten Stand.",
);

const CANCELLED = "Der Auftrag wurde abgesagt, bevor er beim Tab ankam; nichts geändert.";

/**
 * Nimmt einen Auftrag zurück, wenn die Frist um ist oder der Assistent nicht mehr wartet (`signal`).
 * Nur der Tab weiß, ob er schon begonnen hat; antwortet er auch in der Nachfrist nicht, bleibt es offen.
 * Gibt zurück, was beides beendet.
 */
const takeBack = (
  { timeoutMs, graceMs, signal }: { timeoutMs: number; graceMs: number; signal: AbortSignal | undefined },
  withdraw: () => void,
  giveUp: () => void,
): (() => void) => {
  const timers = [setTimeout(withdraw, timeoutMs), setTimeout(giveUp, timeoutMs + graceMs)];
  signal?.addEventListener("abort", withdraw);
  return () => {
    for (const timer of timers) clearTimeout(timer);
    signal?.removeEventListener("abort", withdraw);
  };
};

/**
 * Aufträge für offene Editoren (Plan „MCP-Server“, Phase 4): Jeder Tab, der ein Dokument zum
 * Bearbeiten offen hat, meldet sich hier. Ein Auftrag geht an den Tab dieser Person mit dieser Datei,
 * der zuletzt dazukam; den sieht sie am ehesten. Er antwortet mit einem Text oder warum es nicht ging.
 * Ist die Frist um, nimmt der Server den Auftrag zurück, damit ein spätes „Erlauben“ nicht ausführt,
 * was für den Assistenten schon gescheitert ist. Behalten werden nur offene Tabs und laufende Aufträge.
 */
export const createAgentHub = ({
  timeoutMs = AGENT_JOB_TIMEOUT_MS,
  graceMs = GRACE_MS,
  now = Date.now,
} = {}) => {
  const tabs = new Map<string, Tab>();
  const pending = new Map<string, Pending>();

  const finishAll = (tabId: string, message: string) => {
    for (const job of pending.values()) {
      if (job.tabId !== tabId) continue;
      job.finish(failWith("conflict", { message }));
    }
  };

  const leave = (tabId: string) => {
    tabs.delete(tabId);
    finishAll(tabId, DISCONNECTED);
  };

  /** Sends away the tabs `which` picks: they take no more jobs, and their sockets close. */
  const closeWhere = (which: (tab: Tab) => boolean, code: number, reason: string) => {
    for (const [id, tab] of [...tabs]) {
      if (!which(tab)) continue;
      leave(id);
      tab.close(code, reason);
    }
  };

  return {
    /** A tab with the file open; returns its id. */
    join: (userId: string, fileId: string, send: SendJob, { close = () => {}, session }: TabSocket = {}) => {
      const id = randomUUID();
      tabs.set(id, { userId, fileId, send, close, session, since: now() });
      return id;
    },

    leave,

    /**
     * Checks every tab again, after something may have changed who may edit what (a share, the
     * trash, a move): a tab whose user may no longer edit its file is sent away.
     */
    revalidate: (mayEdit: (userId: string, fileId: string) => boolean) =>
      closeWhere((tab) => !mayEdit(tab.userId, tab.fileId), SOCKET_CLOSE.revoked, "Access revoked"),

    /** A sign-in session ended (signed out, revoked): its tabs are sent away. */
    closeSession: (sessionId: string) =>
      closeWhere((tab) => tab.session === sessionId, SOCKET_CLOSE.signedOut, "Signed out"),

    /** All of a user's sessions ended (Kontext's lockout, bearer.ts): their tabs are sent away. */
    closeUser: (userId: string) =>
      closeWhere((tab) => tab.userId === userId, SOCKET_CLOSE.signedOut, "Signed out"),

    /** The tab's answer to a job it was given. */
    reply: (tabId: string, reply: AgentReply) => {
      const job = pending.get(reply.id);
      if (!job || job.tabId !== tabId) return;
      job.finish(reply.ok ? ok(reply.text) : failWith("conflict", { message: reply.text }));
    },

    /**
     * Führt einen Auftrag im neuesten Tab der Person mit dieser Datei aus; ohne einen sagt es, dass die
     * Datei nicht offen ist. Endet `signal`, wartet der Assistent nicht mehr, und der Auftrag geht zurück.
     */
    dispatch: (
      userId: string,
      fileId: string,
      command: AgentCommand,
      signal?: AbortSignal,
    ): Promise<Result<string>> => {
      const candidates = [...tabs.entries()]
        .filter(([, tab]) => tab.userId === userId && tab.fileId === fileId)
        .sort(([, a], [, b]) => b.since - a.since);
      const [chosen] = candidates;
      if (!chosen) return Promise.resolve(failWith("conflict", { message: AGENT_NOT_OPEN }));
      // Hat die Person schon zugestimmt, begänne der Tab ihn, bevor `withdraw` ankommt.
      if (signal?.aborted) return Promise.resolve(failWith("conflict", { message: CANCELLED }));
      const [tabId, tab] = chosen;
      const id = randomUUID();
      return new Promise((resolve) => {
        const withdraw = () => tab.send({ type: "withdraw", id });
        const clear = takeBack({ timeoutMs, graceMs, signal }, withdraw, () => {
          pending.get(id)?.finish(failWith("conflict", { message: NOT_IN_TIME }));
        });
        pending.set(id, {
          tabId,
          finish: (result) => {
            pending.delete(id);
            clear();
            resolve(result);
          },
        });
        tab.send({ type: "job", id, command });
      });
    },
  };
};

export type AgentHub = ReturnType<typeof createAgentHub>;
