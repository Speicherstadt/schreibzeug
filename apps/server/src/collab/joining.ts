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

/** Wo eine Nachricht das Protokoll kürzen will, oder null; die Teile eines Speicherns wiederholen es nur. */
const cutAt = (data: { [key: string]: unknown }): number | null =>
  typeof data.deleteIndex === "number" &&
  data.deleteIndex >= 0 &&
  (data.type === "unLockDocument" || (data.type === "saveChanges" && data.startSaveChanges === true))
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
  const running = new Map<string, { waitingFor: string; cancel: () => void }>();
  const stop = (fileId: string) => {
    running.get(fileId)?.cancel();
    running.delete(fileId);
  };
  const start = (fileId: string, waitingFor: string) => {
    const run = () => {
      running.delete(fileId);
      expire(fileId);
    };
    running.set(fileId, { waitingFor, cancel: setTimer(run, JOIN_WAIT_MS) });
  };
  return {
    follow: (fileId: string, waitingFor: string | null): void => {
      if ((running.get(fileId)?.waitingFor ?? null) === waitingFor) return;
      stop(fileId);
      if (waitingFor !== null) start(fileId, waitingFor);
    },
    extend: (fileId: string, connectionId: string): void => {
      if (running.get(fileId)?.waitingFor !== connectionId) return;
      stop(fileId);
      start(fileId, connectionId);
    },
  };
};
