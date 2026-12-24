/**
 * Vor dem Speichern sendet die Engine, was das Relay noch nicht hat; von selbst täte sie es erst nach ein
 * bis zwei Sekunden (word/api.js _autoSaveInner). Sonst enthielte die Version Änderungen, die das Protokoll
 * noch nicht zählt, und es gälte gleich darauf wieder als weiter als sie: Alles würde ein zweites Mal
 * gespeichert.
 */
import { type CollabChannel, parseMessage } from "./collab";

/** Wie lange das Speichern höchstens darauf wartet; danach speichert es wie ohne Bestätigung. */
export const SEND_TIMEOUT_MS = 2_000;

/** common/apiBase.js; `canSave` ist falsch, solange die Engine sendet. */
export type SendingApi = {
  readonly canSave: boolean;
  _haveChanges(): boolean;
  asc_Save(isAutoSave: boolean): boolean;
};

/**
 * Wartet auf das `unSaveLock`, mit dem das Relay ein Senden abschließt, oder darauf, dass es eines ablehnt,
 * weil gerade jemand anderes sendet (common/docscoapi.js _onSaveLock); falsch nach der Frist.
 */
const sendingDone = (channel: Pick<CollabChannel, "observe">, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const finish = (done: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(done);
    };
    const timer = setTimeout(() => finish(false), ms);
    const stop = channel.observe((json) => {
      const message = parseMessage(json) as { type?: unknown; saveLock?: unknown } | null;
      const refused = message?.type === "saveLock" && message.saveLock === true;
      if (message?.type === "unSaveLock" || refused) finish(true);
    });
  });

/** Falsch, wenn das Relay nicht geantwortet hat; wahr auch, wenn es nichts zu senden gab. */
export const sendPending = async (
  api: SendingApi,
  channel: Pick<CollabChannel, "observe">,
): Promise<boolean> => {
  // Läuft schon ein Senden, zählt das Protokoll es noch nicht; was danach getippt wurde, fehlt darin.
  if (!api.canSave && !(await sendingDone(channel, SEND_TIMEOUT_MS))) return false;
  return !api._haveChanges() || !api.asc_Save(true) || sendingDone(channel, SEND_TIMEOUT_MS);
};
