/**
 * Vor dem Speichern sendet die Engine, was das Relay noch nicht hat; bearbeitet jemand allein, täte sie es
 * von selbst erst nach ein bis zwei Sekunden (word/api.js _autoSaveInner). Sonst enthielte die Version Änderungen, die das Protokoll
 * noch nicht zählt, und es gälte gleich darauf wieder als weiter als sie: Alles würde ein zweites Mal
 * gespeichert.
 */
import { type CollabChannel, parseMessage } from "./collab";
import type { CoreEvent, CoreState } from "./core-state";

/** Wie lange das Speichern höchstens darauf wartet; danach speichert es wie ohne Bestätigung. */
export const SEND_TIMEOUT_MS = 2_000;

/** Wie oft nachgesehen wird; die Engine selbst übernimmt alle 40 ms (common/apiBase.js _autoSave). */
const APPLY_POLL_MS = 20;

/** common/apiBase.js; `canSave` ist falsch, solange die Engine sendet. */
export type SendingApi = {
  readonly canSave: boolean;
  _haveChanges(): boolean;
  _haveOtherChanges(): boolean;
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

/** Wartet, bis die Engine Änderungen von anderen übernommen hat; das tut sie von selbst (_autoSave). */
const othersApplied = async (api: SendingApi, until: number): Promise<void> => {
  while (api._haveOtherChanges() && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, APPLY_POLL_MS));
};

/**
 * Falsch, wenn das Relay nicht geantwortet hat; wahr auch, wenn es nichts zu senden gab. Danach wartet es
 * auf das, was währenddessen von anderen kam: Das Protokoll zählt es schon, der Kopie fehlte es.
 */
export const sendPending = async (
  api: SendingApi,
  channel: Pick<CollabChannel, "observe">,
  isReady: () => boolean = () => true,
): Promise<boolean> => {
  const until = Date.now() + SEND_TIMEOUT_MS;
  const done = () => sendingDone(channel, until - Date.now());
  // Läuft schon ein Senden, zählt das Protokoll es noch nicht; was danach getippt wurde, fehlt darin.
  if (!api.canSave && !(await done())) return false;
  // Beim Warten kann jemand eine Zelle geöffnet haben (`isReady`): Senden schlösse sie mitten im Tippen.
  if (api._haveChanges() && isReady() && api.asc_Save(true) && !(await done())) return false;
  await othersApplied(api, until);
  return true;
};

/**
 * Sendet vor einem Speichern, was offen ist; allein, ohne `channel`, gibt es nichts zu senden. Fällt die
 * Engine dabei aus, fehlt ihrer Kopie, was die anderen seither schreiben: Als neueste Version nähme sie
 * es ihnen weg (docs/internals/collaboration-saving.md, „When an engine fails“).
 */
export const sendBeforeSave = async <Api extends SendingApi>(
  api: Api,
  channel: Pick<CollabChannel, "observe"> | undefined,
  {
    store,
    dispatch,
    isTyping,
  }: {
    store: { get: () => Pick<CoreState, "document"> };
    dispatch: (event: CoreEvent) => void;
    /** Ob gerade in eine Zelle getippt wird: Senden schlösse sie (cell/api.js _prepareSave). */
    isTyping: (() => boolean) | undefined;
  },
): Promise<void> => {
  const { connected, ended, failed } = store.get().document;
  const isReady = () => !isTyping?.();
  if (!channel || !connected || ended || failed || !isReady()) return;
  if (!(await sendPending(api, channel, isReady))) dispatch({ type: "silent" });
  if (store.get().document.failed) throw new Error("The engine failed.");
};

/** Eine Kopie von vor dem Senden: Sie steht mit `copy` fest, die Datei macht erst der Aufruf des Ergebnisses. */
export type EarlyCopy = {
  copy: () => () => Promise<Uint8Array>;
  /** Ob gerade jemand tippt und eine neue Kopie das abschnitte. */
  cutsTyping: () => boolean;
};

/**
 * Lässt zuerst senden (`send`) und nimmt dann die Kopie (`file`) mit dem, was sie vom Protokoll enthält
 * (`held`). Schnitte sie jemanden ab, der inzwischen weitertippt, gilt die Kopie von vorher mit dem Stand
 * von vorher; was danach kam, speichert das nächste Speichern.
 */
export const copyAfterSending = async <Held>({
  send,
  held,
  file,
  early,
}: {
  send: () => Promise<void>;
  held: () => Held;
  file: () => Promise<Uint8Array>;
  early: EarlyCopy | undefined;
}): Promise<Held & { bytes: Uint8Array }> => {
  const before = early && { file: early.copy(), held: held() };
  await send();
  const { held: holds, file: make } = before && early.cutsTyping() ? before : { held: held(), file };
  return { bytes: await make(), ...holds };
};
