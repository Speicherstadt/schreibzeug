import { randomUUID } from "node:crypto";
import {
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

/** How long a tab has for a job; the engine is quick, a person may still be asked to agree. */
export const JOB_TIMEOUT_MS = 120_000;

/** Wie lange ein Tab nach Ablauf noch hat, um zu sagen, ob er den Auftrag schon begonnen hat. */
const GRACE_MS = 5_000;

const OUTCOME_OPEN =
  "Ob er den Auftrag ausgeführt hat, ist offen: Sieh im Dokument nach, bei einem PDF im Ordner daneben, bevor du ihn wiederholst.";

/**
 * Nimmt einen Auftrag zurück, wenn die Frist um ist oder der Assistent nicht mehr wartet (`signal`).
 * Nur der Tab weiß, ob er schon begonnen hat; sagt er es auch in der Nachfrist nicht, bleibt es offen.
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
export const createAgentHub = ({ timeoutMs = JOB_TIMEOUT_MS, graceMs = GRACE_MS, now = Date.now } = {}) => {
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
    finishAll(tabId, `Der Tab mit dem Dokument ist nicht mehr verbunden. ${OUTCOME_OPEN}`);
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
      const [tabId, tab] = chosen;
      const id = randomUUID();
      return new Promise((resolve) => {
        const withdraw = () => tab.send({ type: "withdraw", id });
        const clear = takeBack({ timeoutMs, graceMs, signal }, withdraw, () => {
          const message = `Der Tab hat nicht rechtzeitig geantwortet. ${OUTCOME_OPEN}`;
          pending.get(id)?.finish(failWith("conflict", { message }));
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
        // War er schon vorher weg, meldet das Signal nichts mehr.
        if (signal?.aborted) withdraw();
      });
    },
  };
};

export type AgentHub = ReturnType<typeof createAgentHub>;
