/*
 * Zu zweit ändert die Engine erst und fragt dann das Relay nach den Sperren dafür (common/docscoapi.js
 * askLock). Lehnt es ab, nimmt sie die Änderung zurück (word/Editor/CollaborativeEditing.js
 * OnCallback_AskLock), ohne es dem Aufrufer zu sagen. Wer wissen will, ob seine Änderung gilt, wartet
 * hier auf die Antwort.
 */

/** Die Engine gibt selbst nach 10 s auf (docscoapi.js errorTimeOut); während sie speichert, fragt sie später. */
const ANSWER_TIMEOUT_MS = 20_000;

type LockAnswer = { error?: unknown };
type LockApi = { CoAuthoringApi: { askLock(...args: unknown[]): void } };

/** Führt `run` aus und wartet auf alle Sperren, nach denen die Engine dabei fragt. */
export const withLockAnswer = async <T>(
  { CoAuthoringApi: relay }: LockApi,
  run: () => T | Promise<T>,
): Promise<{ value: T; isGranted: boolean }> => {
  const askLock = relay.askLock;
  const answers: Promise<boolean>[] = [];
  relay.askLock = (ids, callback) => {
    answers.push(
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Ob die Änderung gilt, ist offen: Der Server hat nicht geantwortet.")),
          ANSWER_TIMEOUT_MS,
        );
        askLock.call(relay, ids, (answer: LockAnswer) => {
          clearTimeout(timer);
          (callback as ((answer: LockAnswer) => void) | undefined)?.(answer);
          resolve(!answer.error);
        });
      }),
    );
  };
  let value: T;
  try {
    value = await run();
  } finally {
    relay.askLock = askLock;
  }
  return { value, isGranted: (await Promise.all(answers)).every(Boolean) };
};

/** Was `run` ergab, oder `undefined`, wenn die Engine es mangels Sperre zurückgenommen hat. */
export const valueIfGranted = async <T>(api: LockApi, run: () => T | Promise<T>): Promise<T | undefined> => {
  const { value, isGranted } = await withLockAnswer(api, run);
  return isGranted ? value : undefined;
};
