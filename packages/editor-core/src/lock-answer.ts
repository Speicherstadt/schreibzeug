/*
 * Zu zweit ändert der Texteditor erst und fragt dann das Relay nach den Sperren dafür. Bis zur Antwort
 * hält er die globale Sperre, und lehnt das Relay ab, nimmt er die Änderung zurück
 * (word/Editor/CollaborativeEditing.js OnEnd_CheckLock, OnCallback_AskLock), ohne es dem Aufrufer zu
 * sagen. Wer wissen will, ob seine Änderung gilt, wartet hier auf die Antwort. Allein hält er die
 * globale Sperre nicht und nimmt auch nach einer Absage nichts zurück. Die Tabelle fragt für ein
 * Builder-Skript gar nicht.
 */

/** Die Engine gibt selbst nach 10 s auf (common/docscoapi.js errorTimeOut); solange sie speichert, fragt sie erst danach. */
export const ANSWER_TIMEOUT_MS = 20_000;

type AskLock = (...args: unknown[]) => void;
type LockApi = {
  CoAuthoringApi: { askLock: AskLock };
  /** common/CollaborativeEditingBase.js; nur Text und Präsentation. */
  WordControl?: { m_oLogicDocument?: { CollaborativeEditing?: { Get_GlobalLock(): boolean } } | null };
};

/** Lässt `run` laufen und gibt jede Sperranfrage der Engine dabei an `askLock`. */
const withAskLock = async <T>(
  relay: LockApi["CoAuthoringApi"],
  askLock: AskLock,
  run: () => T | Promise<T>,
): Promise<T> => {
  const before = relay.askLock;
  relay.askLock = askLock;
  try {
    return await run();
  } finally {
    relay.askLock = before;
  }
};

/** Was `run` ergab, sobald feststeht, dass es gilt; `undefined`, wenn die Engine es zurückgenommen hat. */
export const valueIfGranted = async <T>(api: LockApi, run: () => T | Promise<T>): Promise<T | undefined> => {
  const relay = api.CoAuthoringApi;
  const editing = api.WordControl?.m_oLogicDocument?.CollaborativeEditing;
  if (!editing) return run();
  const askLock = relay.askLock;
  const answers: Promise<boolean>[] = [];
  const listening: AskLock = (ids, callback) => {
    answers.push(
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Ob die Änderung gilt, ist offen: Der Server hat nicht geantwortet.")),
          ANSWER_TIMEOUT_MS,
        );
        askLock.call(relay, ids, (answer: { error?: unknown }) => {
          clearTimeout(timer);
          const isTakenBack = Boolean(answer.error) && editing.Get_GlobalLock();
          (callback as ((answer: unknown) => void) | undefined)?.(answer);
          resolve(!isTakenBack);
        });
      }),
    );
  };
  const value = await withAskLock(relay, listening, run);
  return (await Promise.all(answers)).every(Boolean) ? value : undefined;
};
