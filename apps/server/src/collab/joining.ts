/**
 * Wer dazukommt, während jemand allein bearbeitet, wartet, bis dessen Engine auf gemeinsames
 * Bearbeiten umgestellt hat (docs/collaboration.md, „Waiting for the first editor“). Allein nimmt sie
 * ein Rückgängig zurück, indem sie das Protokoll kürzt, und sendet es erst nach bis zu zwei Sekunden;
 * beim Umstellen holt sie das nach (sdkjs common/apiBase.js _unlockDocument). Bekäme der Neue das
 * Protokoll vorher, behielte seine Kopie, was zurückgenommen ist. DocsCoServer lässt ihn genauso warten
 * (DocsCoServer.js endAuth `lockAuth`, checkEndAuthLock).
 */

/** Wie lange jemand auf die Umstellung wartet; eine Engine, die da ist, braucht dafür Millisekunden. */
export const JOIN_WAIT_MS = 10_000;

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
 * Hält je Datei die Frist für den, auf den gewartet wird: `follow` nach jedem Schritt der Sitzung.
 * Läuft sie ab, muss er gehen (`expire`), wie bei DocsCoServer (setLockDocumentTimer): Antwortete er
 * später doch noch, striche er Änderungen, die andere schon haben.
 */
export const createJoinWaits = (
  setTimer: (run: () => void, ms: number) => () => void,
  expire: (fileId: string, connectionId: string) => void,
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
      expire(fileId, waitingFor);
    };
    running.set(fileId, { waitingFor, cancel: setTimer(run, JOIN_WAIT_MS) });
  };
};
