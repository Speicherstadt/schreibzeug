/**
 * Wer dazukommt, während jemand allein bearbeitet, wartet, bis dessen Engine auf gemeinsames
 * Bearbeiten umgestellt hat (docs/collaboration.md, „Waiting for the first editor“). Allein nimmt sie
 * ein Rückgängig zurück, indem sie das Protokoll kürzt, und sendet es erst nach bis zu zwei Sekunden;
 * beim Umstellen holt sie das nach (sdkjs common/apiBase.js _unlockDocument). Bekäme der Neue das
 * Protokoll vorher, behielte seine Kopie, was zurückgenommen ist. DocsCoServer lässt ihn genauso warten
 * (DocsCoServer.js endAuth `lockAuth`, checkEndAuthLock).
 */

/**
 * Wie lange jemand auf die Umstellung wartet. Eine Engine antwortet, sobald sie nicht rechnet: meist in
 * Millisekunden, auf einem langsamen Gerät mitten im Tippen auch erst nach vielen Sekunden. Der Editor
 * dessen, der wartet, gibt das Öffnen nach 60 s auf (editor-core document.ts `timeoutMs`).
 */
export const JOIN_WAIT_MS = 20_000;

type Editor = { connectionId: string; id: string; view: boolean };

/** Ein Platz, der schon vergeben ist, und die URL, unter der die Engine ihre eigene Kopie öffnet. */
export type Waiting<P extends Editor> = { participant: P; url: string | null };

type Joinable = {
  participants: readonly Editor[];
  changes: ReadonlyArray<{ user: string }>;
  waitingFor: string | null;
};

/**
 * Auf wen jemand wartet, der dazukommt, oder null. Nur wer allein bearbeitet, kürzt das Protokoll,
 * und nur um eigene Änderungen an seinem Ende: Ist die letzte nicht von ihm, gibt es nichts
 * zurückzunehmen. (DocsCoServer wartet beim zweiten Bearbeiter immer.) Wer nur ansieht, wartet nicht:
 * Seine Engine folgt einer Kürzung (cell/api.js onChangesIndex).
 */
export const waitsFor = (session: Joinable, newcomer: Editor): string | null => {
  if (newcomer.view) return null;
  if (session.waitingFor) return session.waitingFor;
  const [first, ...more] = session.participants.filter(({ view }) => !view);
  const alone = first && more.length === 0;
  return alone && session.changes.at(-1)?.user === first.id ? first.connectionId : null;
};

/**
 * Ob diese Nachricht die Umstellung abschließt: Das sagt `unlock`, mit `unLockDocument` oder am Ende
 * eines Speicherns, das gerade lief (common/apiBase.js _onSaveCallback, `canUnlockDocument2`).
 */
export const hasSwitched = (data: { [key: string]: unknown }): boolean =>
  data.unlock === true &&
  (data.type === "unLockDocument" || (data.type === "saveChanges" && data.endSaveChanges === true));

/**
 * Wer in der Frist nicht geantwortet hat: Die anderen haben das Protokoll inzwischen. Bis zur Antwort
 * bekommt er nichts von ihnen, sonst zählte seine Engine ab dem neuen Ende (common/docscoapi.js
 * _updateChanges), und nichts verriete mehr, was sie zurücknimmt. `length` ist die Länge, die sie
 * kennt; was andere ab `from` geschrieben haben, holt er danach nach.
 */
export type Overdue = { connectionId: string; length: number; from: number };

const CUTTING = new Set(["saveChanges", "unLockDocument"]);

/** Wo eine Nachricht das Protokoll kürzen will, oder null; die Teile eines Speicherns wiederholen es nur. */
const cutAt = (data: { [key: string]: unknown }): number | null =>
  CUTTING.has(String(data.type)) &&
  typeof data.deleteIndex === "number" &&
  data.deleteIndex >= 0 &&
  (data.type === "unLockDocument" || data.startSaveChanges === true)
    ? data.deleteIndex
    : null;

/**
 * Eine Nachricht dessen, der zu spät antwortet, so, wie sie jetzt gilt: Nimmt er nichts zurück, streicht
 * sie nichts, auch nicht, was andere inzwischen geschrieben haben. Null, wenn er etwas zurücknimmt, das
 * sie schon in ihrer Kopie haben: Dann stimmten die Kopien nicht mehr überein, und er muss gehen.
 */
export const lateMessage = <Data extends { [key: string]: unknown }>(
  { length }: Overdue,
  data: Data,
  logLength: number,
): Data | null => {
  const cut = cutAt(data);
  if (cut === null) return data;
  return cut < length ? null : { ...data, deleteIndex: logLength };
};

/**
 * Was danach noch aussteht: nichts, wenn er umgestellt hat, sonst mit dem, was er eben schrieb. Ohne
 * `deleteIndex` zählt seine Engine ab dem Ende des ganzen Protokolls weiter (docscoapi.js _onUnSaveLock).
 */
export const stillOverdue = (
  overdue: Overdue,
  data: { [key: string]: unknown },
  before: number,
  after: number,
): Overdue | null => {
  if (hasSwitched(data)) return null;
  if (after === before) return overdue;
  return {
    ...overdue,
    length: typeof data.deleteIndex === "number" ? overdue.length + after - before : after,
  };
};

/** Hält je Datei die Frist für den, auf den gewartet wird: aufzurufen nach jedem Schritt der Sitzung. */
export const createJoinWaits = (
  setTimer: (run: () => void, ms: number) => () => void,
  expire: (fileId: string) => void,
) => {
  const running = new Map<string, { waitingFor: string; cancel: () => void }>();
  return (fileId: string, waitingFor: string | null): void => {
    const current = running.get(fileId);
    if ((current?.waitingFor ?? null) === waitingFor) return;
    current?.cancel();
    running.delete(fileId);
    if (waitingFor === null) return;
    const run = () => {
      running.delete(fileId);
      expire(fileId);
    };
    running.set(fileId, { waitingFor, cancel: setTimer(run, JOIN_WAIT_MS) });
  };
};
