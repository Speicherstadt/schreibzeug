/**
 * Wer dazukommt, während jemand allein bearbeitet, wartet, bis dessen Engine auf gemeinsames
 * Bearbeiten umgestellt hat (docs/internals/collaboration-protocol.md, „Waiting for the first editor“). Allein nimmt sie
 * ein Rückgängig zurück, indem sie das Protokoll kürzt, und sendet es erst nach bis zu zwei Sekunden;
 * beim Umstellen holt sie das nach (sdkjs common/apiBase.js _unlockDocument). Bekäme der Neue das
 * Protokoll vorher, behielte seine Kopie, was zurückgenommen ist. DocsCoServer lässt ihn genauso warten
 * (DocsCoServer.js endAuth `lockAuth`, checkEndAuthLock).
 */

import { createWaits } from "./waits";

/**
 * Wie lange jemand auf die Umstellung wartet. Eine Engine antwortet, sobald sie nicht rechnet: meist in
 * Millisekunden, auf einem langsamen Gerät mitten im Tippen auch erst nach vielen Sekunden. Der Editor
 * dessen, der wartet, gibt das Öffnen nach 60 s auf (editor-core document.ts `timeoutMs`).
 */
export const JOIN_WAIT_MS = 20_000;

/**
 * Wie lange höchstens, auch wenn der Erste immer weiter Teile eines Speicherns sendet und die Frist damit
 * neu beginnt: vor den 60 s, nach denen der Editor des Wartenden aufgibt.
 */
export const JOIN_LIMIT_MS = 45_000;

type Editor = { connectionId: string; id: string; view: boolean };

/**
 * Ein Platz, der schon vergeben ist, dazu die URL, unter der die Engine ihre eigene Kopie öffnet, und ihr
 * Editor (locks.ts EDITOR_TYPE).
 */
export type Waiting<P extends Editor> = { participant: P; url: string | null; editorType: number };

type Joinable = { participants: readonly Editor[]; waitingFor: string | null };

/**
 * Auf wen jemand wartet, der dazukommt, oder null: wie bei DocsCoServer immer auf den, der allein
 * bearbeitet. Ob der etwas zurücknimmt, verrät das Protokoll nicht: Auch seine erste Änderung kann noch
 * unterwegs sein. Wer nur ansieht, wartet nicht: Seine Engine folgt einer Kürzung (cell/api.js
 * onChangesIndex).
 */
export const waitsFor = (session: Joinable, newcomer: Editor): string | null => {
  if (newcomer.view) return null;
  if (session.waitingFor) return session.waitingFor;
  const [first, ...more] = session.participants.filter(({ view }) => !view);
  return first && more.length === 0 ? first.connectionId : null;
};

/** Eine Verbindung, die weggeschickt wird, und warum. */
export type Leaving = { id: string; reason: string };

/**
 * In welcher Reihenfolge mehrere zugleich gehen, etwa wenn ihnen der Zugriff entzogen wird: Wartende
 * zuerst. Ginge der Erste vor ihnen, ließe sein Weggang sie noch hinein, und sie bekämen das Protokoll.
 */
export const waitingFirst = (
  leaving: readonly Leaving[],
  sessions: ReadonlyArray<{ waiting: readonly Waiting<Editor>[] }>,
): Leaving[] => {
  const waiting = sessions.flatMap((session) =>
    session.waiting.map((entry) => entry.participant.connectionId),
  );
  const isWaiting = ({ id }: Leaving) => waiting.includes(id);
  return [...leaving.filter(isWaiting), ...leaving.filter((one) => !isWaiting(one))];
};

/**
 * Ob diese Nachricht die Umstellung abschließt: Das sagt `unlock`, mit `unLockDocument` oder am Ende
 * eines Speicherns, das gerade lief (common/apiBase.js _onSaveCallback, `canUnlockDocument2`).
 */
export const hasSwitched = (data: { [key: string]: unknown }): boolean =>
  data.unlock === true &&
  (data.type === "unLockDocument" || (data.type === "saveChanges" && data.endSaveChanges === true));

/**
 * Wer noch nicht umgestellt hat, obwohl die anderen das Protokoll haben: nach der Frist, oder weil er
 * nach einem Abriss zurückkommt. Bis zur Antwort bekommt er nichts von ihnen, sonst zählte seine Engine
 * ab dem neuen Ende (common/docscoapi.js _updateChanges), und nichts verriete mehr, was sie zurücknimmt.
 * Was andere ab `from` geschrieben haben, holt er danach nach.
 */
export type Overdue = { connectionId: string; from: number };

/** Wie weit seine Kopie reicht: bis zur ersten Änderung eines anderen ab `from`. */
export const knownLength = (
  changes: ReadonlyArray<{ user: string }>,
  { from }: Overdue,
  user: string | undefined,
): number => {
  const index = changes.findIndex((change, i) => i >= from && change.user !== user);
  return index === -1 ? changes.length : index;
};

/**
 * Wer nach einem Abriss zurückkommt, und ob er dabei umstellen muss (`switches`): Sind andere da, ja. Wartet
 * jemand auf seine vorige Verbindung (`earlier`), dann jetzt auf diese; sonst ist er verspätet. Wer nur
 * noch ansehen darf, stellt nicht mehr um, und niemand wartet auf ihn.
 */
export const comeBack = (
  session: Joinable & {
    waiting: readonly unknown[];
    changes: readonly unknown[];
    overdue: readonly Overdue[];
  },
  { connectionId, id, view }: Editor,
  earlier: string | undefined,
): { switches: boolean; waitingFor: string | null; overdue: Overdue[] } => {
  const { participants, waiting, waitingFor, overdue, changes } = session;
  const switches = !view && (waiting.length > 0 || participants.some((p) => !p.view && p.id !== id));
  const awaited = earlier !== undefined && waitingFor === earlier;
  const owed = overdue.find((late) => late.connectionId === earlier);
  const late = switches && !awaited ? [{ connectionId, from: owed?.from ?? changes.length }] : [];
  return {
    switches,
    waitingFor: awaited ? (view ? null : connectionId) : waitingFor,
    overdue: [...overdue.filter((entry) => entry !== owed), ...late],
  };
};

/**
 * Wo eine Nachricht das Protokoll kürzen will, oder null; die Teile eines Speicherns wiederholen es nur.
 * `startSaveChanges` gilt wie in session.ts `saveChanges`.
 */
const cutAt = (data: { [key: string]: unknown }): number | null =>
  typeof data.deleteIndex === "number" &&
  data.deleteIndex >= 0 &&
  (data.type === "unLockDocument" || (data.type === "saveChanges" && Boolean(data.startSaveChanges)))
    ? data.deleteIndex
    : null;

/**
 * Eine Nachricht dessen, der noch nicht umgestellt hat, so, wie sie jetzt gilt: Nimmt er nichts zurück,
 * streicht sie nichts, auch nicht, was andere inzwischen geschrieben haben. Null, wenn die Kopien danach
 * nicht mehr übereinstimmten und er gehen muss: Er nimmt zurück, was andere schon haben, oder schreibt
 * (`adds`) hinter Änderungen, die seine Kopie noch nicht hat.
 */
export const lateMessage = <Data extends { [key: string]: unknown }>(
  data: Data,
  { known, length, adds }: { known: number; length: number; adds: boolean },
): Data | null => {
  if (adds && known < length) return null;
  const cut = cutAt(data);
  if (cut === null) return data;
  return cut < known ? null : { ...data, deleteIndex: length };
};

/**
 * Hält je Datei die Frist für den, auf den gewartet wird: `follow` nach jedem Schritt der Sitzung,
 * `extend` nach jedem Teil eines Speicherns (DocsCoServer.js saveChanges, setLockDocumentTimer).
 */
export const createJoinWaits = (
  setTimer: (run: () => void, ms: number) => () => void,
  expire: (fileId: string) => void,
) => {
  const waits = createWaits(setTimer, JOIN_WAIT_MS);
  const limits = createWaits(setTimer, JOIN_LIMIT_MS);
  const waitedFor = new Map<string, string>();
  const stop = (fileId: string) => {
    waits.stop(fileId);
    limits.stop(fileId);
    waitedFor.delete(fileId);
  };
  const end = (fileId: string) => () => {
    stop(fileId);
    expire(fileId);
  };
  return {
    follow: (fileId: string, waitingFor: string | null): void => {
      if ((waitedFor.get(fileId) ?? null) === waitingFor) return;
      if (waitingFor === null) return void stop(fileId);
      // Kommt der Erwartete mit einer neuen Verbindung zurück, läuft die Obergrenze weiter.
      if (!waitedFor.has(fileId)) limits.start(fileId, end(fileId));
      waitedFor.set(fileId, waitingFor);
      waits.start(fileId, end(fileId));
    },
    extend: (fileId: string, connectionId: string): void => {
      if (waitedFor.get(fileId) === connectionId) waits.start(fileId, end(fileId));
    },
  };
};
