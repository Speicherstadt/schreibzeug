import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHub, type FileAccess, type HubUser } from "../src/collab/hub";
import { createJournal } from "../src/collab/journal";
import { LOAD_BUDGET } from "../src/collab/limits";
import { connect, migrateDatabase } from "../src/db/database";
import { nameKey, nodes } from "../src/db/schema";
import { letIn } from "./switching";

/**
 * Ein Hub mit mitgeschriebenem Protokoll auf einer echten SQLite-Datei, wie in main.ts. `restart`
 * schließt die Datenbank, öffnet sie neu und startet einen neuen Hub darauf: alles im Speicher ist weg.
 */

export const NOW = 1_800_000_000_000;
export const IDLE_MS = 1000;
export const ANNA: HubUser = { id: "anna", name: "Anna" };
export const BEN: HubUser = { id: "ben", name: "Ben" };
export const CARLA: HubUser = { id: "carla", name: "Carla" };

type Message = Record<string, unknown>;
type Access = (fileId: string, userId: string) => FileAccess | null;

export const change = (changes: string[]) => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
});

/** Die letzte Nachricht dieses Typs. */
export const last = (messages: Message[], type: string) => messages.filter((m) => m.type === type).at(-1);

/** Die Tabellen des Protokolls (Migration 0009). */
export const TABLES = ["collab_sessions", "collab_session_ids", "collab_changes"] as const;

/** `loadBudget`: wie viele Bytes Protokoll der Hub beim Start höchstens lädt (limits.ts LOAD_BUDGET). */
export const startJournaled = async ({ loadBudget }: { loadBudget?: number } = {}) => {
  const dir = await mkdtemp(join(tmpdir(), "schreibzeug-journal-"));
  const path = join(dir, "schreibzeug.db");
  let connection = connect(path);
  migrateDatabase(connection.db);

  let clock = NOW;
  let access: Access = () => ({ version: 5, role: "edit" });
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const logged: unknown[] = [];

  const makeHub = () =>
    createHub({
      access: async (fileId, userId) => access(fileId, userId),
      now: () => clock,
      idleMs: IDLE_MS,
      setTimer: (run, ms) => {
        const timer = { run, ms, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      journal: createJournal(connection.db, (...args) => logged.push(args), {
        ...LOAD_BUDGET,
        bytes: loadBudget ?? LOAD_BUDGET.bytes,
      }),
    });
  let hub = makeHub();

  /** Eine Datei an Version 5, wie sie `access` meldet. */
  const addFile = (name = "geteilt.docx") =>
    connection.db
      .insert(nodes)
      .values({ kind: "file", name, nameKey: nameKey(name), mime: "application/x-test", size: 1, version: 5 })
      .returning({ id: nodes.id })
      .get().id;

  /** Was die Engine jeder Verbindung bekam, auch über ihre früheren Verbindungen und von vor einem Neustart. */
  const received = new Map<string, Message[][]>();
  /** Die Zeit der letzten fremden Änderung, die sie bekam, wie die Engine sie sich merkt (docscoapi.js _updateChanges). */
  const lastOtherTime = (id: string, user: HubUser): number => {
    const heard = (received.get(id) ?? []).flat();
    const { indexUser } = heard.find(({ type }) => type === "auth") ?? {};
    return (
      heard
        .flatMap(({ type, changes }) =>
          type === "authChanges" || type === "saveChanges"
            ? (changes as Array<{ time: number; user: string }>)
            : [],
        )
        .findLast((change) => change.user !== `${user.id}${indexUser}`)?.time ?? -1
    );
  };

  /** Eine Verbindung ohne `auth`: was sie bekommt, steht in `messages`. */
  const open = async (fileId: string, user: HubUser) => {
    const messages: Message[] = [];
    const id = await hub.open(fileId, user, (message) => messages.push(message));
    if (id !== null) received.set(id, [messages]);
    return { id: id as string, refused: id === null, messages, key: messages[0]?.key as string };
  };

  /** Eine Verbindung, die sich anmeldet, wie es die Engine nach dem Öffnen tut. */
  const joinAs = async (fileId: string, user: HubUser) => {
    const opened = await open(fileId, user);
    hub.message(opened.id, { type: "auth", user: { id: user.id }, openCmd: { url: `blob:${user.id}` } });
    letIn(hub, fileId);
    return opened;
  };

  /** Eine Engine kommt mit ihrer alten Sitzungskennung zurück (docscoapi.js, Wiederverbindung). */
  const comeBack = async (fileId: string, user: HubUser, sessionId: string, extra: Message = {}) => {
    const opened = await open(fileId, user);
    received.set(opened.id, [...(received.get(sessionId) ?? []), opened.messages]);
    hub.message(opened.id, {
      type: "auth",
      user: { id: user.id },
      sessionId,
      lastOtherSaveTime: lastOtherTime(sessionId, user),
      ...extra,
    });
    letIn(hub, fileId);
    return opened;
  };

  const restart = () => {
    for (const timer of timers.splice(0)) timer.cancelled = true;
    connection.close();
    connection = connect(path);
    hub = makeHub();
  };

  /** Lässt die Wartezeiten ablaufen. */
  const fire = () => {
    for (const timer of timers.splice(0)) if (!timer.cancelled) timer.run();
  };

  /** Wie viele Zeilen eine Tabelle des Protokolls zur Datei hält. */
  const rows = (table: (typeof TABLES)[number], fileId: string) =>
    (
      connection.db.$client.query(`select count(*) as n from ${table} where file_id = ?`).get(fileId) as {
        n: number;
      }
    ).n;

  const stop = async () => {
    connection.close();
    await rm(dir, { recursive: true, force: true });
  };

  return {
    get hub() {
      return hub;
    },
    get db() {
      return connection.db;
    },
    dir,
    path,
    timers,
    logged,
    advance: (ms: number) => {
      clock += ms;
    },
    setAccess: (next: Access) => {
      access = next;
    },
    addFile,
    open,
    join: joinAs,
    comeBack,
    restart,
    fire,
    rows,
    stop,
  };
};

export type Journaled = Awaited<ReturnType<typeof startJournaled>>;
