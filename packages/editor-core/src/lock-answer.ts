/*
 * Zu zweit ändert der Texteditor, ohne auf die Antwort des Relays zu den Sperren dafür zu warten. Bis
 * dahin hält er die globale Sperre. Hält laut Antwort jemand anderes die Stelle (common/docscoapi.js
 * _onGetLock), nimmt er die Änderung zurück (word/Editor/CollaborativeEditing.js OnEnd_CheckLock,
 * OnCallback_AskLock), ohne es dem Aufrufer zu sagen. Wer wissen will, ob seine Änderung gilt, wartet
 * hier auf die Antwort. Allein hält er die globale Sperre nicht und nimmt auch nach einer Absage nichts
 * zurück. Die Tabelle fragt für ein Builder-Skript gar nicht.
 *
 * Bricht die Verbindung ab, hält die Engine die globale Sperre ein weiteres Mal (common/apiBase.js
 * sync_StartAction; Set_GlobalLock zählt). Zu zweit bleibt die Änderung dann trotz Absage stehen, weil
 * Document_Undo unter der Sperre nichts tut; allein nimmt sie den letzten Punkt zurück, auch wenn das
 * inzwischen Getipptes ist. Deshalb zählt der Verlauf, nicht die Absage.
 *
 * Läuft gerade ein Speichern, geht die Änderung mit, und die Sperre fragt die Engine erst danach
 * (common/docscoapi.js askLock). Zu zweit ist der Verlauf dann leer (CollaborativeEditing.js Send_Changes);
 * zurück nimmt die Engine Gesendetes nur, wenn sie das mit `forceSaveUndoRequest` vormerkt (Document_Undo).
 */

/** Die Engine gibt selbst nach 10 s auf (common/docscoapi.js errorTimeOut); solange sie speichert, fragt sie erst danach. */
export const ANSWER_TIMEOUT_MS = 20_000;

type AskLock = (...args: unknown[]) => void;
type History = { Points: unknown[]; Index: number };
type LockApi = {
  CoAuthoringApi: { askLock: AskLock };
  isLongAction(): boolean;
  /** common/apiBase.js: Das nächste Speichern nimmt die zuletzt gesendete eigene Änderung zurück. */
  forceSaveUndoRequest?: boolean;
  /** common/CollaborativeEditingBase.js; nur Text und Präsentation. */
  WordControl?: {
    m_oLogicDocument?: { CollaborativeEditing?: { Get_GlobalLock(): boolean }; History?: History } | null;
  };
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

/** Die Änderung gilt, die Engine wollte sie zurücknehmen, oder es ist offen, ob sie es noch tut. */
type Answer = "kept" | "refused" | "open";

/** word/Editor/History.js: Was im Dokument steht, sind die Punkte bis `Index`. */
const isApplied = ({ Points, Index }: History, point: unknown): boolean => {
  const at = Points.indexOf(point);
  return at >= 0 && at <= Index;
};

/** Was `run` ergab, sobald feststeht, dass es gilt; `undefined`, wenn die Engine es zurückgenommen hat. */
export const valueIfGranted = async <T>(api: LockApi, run: () => T | Promise<T>): Promise<T | undefined> => {
  const relay = api.CoAuthoringApi;
  const { CollaborativeEditing: editing, History: history } = api.WordControl?.m_oLogicDocument ?? {};
  if (!editing || !history) return run();
  const askLock = relay.askLock;
  const answers: Promise<Answer>[] = [];
  const listening: AskLock = (ids, callback) => {
    answers.push(
      new Promise((resolve) => {
        const timer = setTimeout(
          () => resolve(editing.Get_GlobalLock() ? "open" : "kept"),
          ANSWER_TIMEOUT_MS,
        );
        askLock.call(relay, ids, (answer: { error?: unknown }) => {
          clearTimeout(timer);
          const isRefused = Boolean(answer.error) && editing.Get_GlobalLock();
          const isSent = history.Points.length === 0;
          (callback as ((answer: unknown) => void) | undefined)?.(answer);
          const isLeft = isSent && !api.isLongAction() && !api.forceSaveUndoRequest;
          resolve(isRefused && !isLeft ? "refused" : "kept");
        });
      }),
    );
  };
  const value = await withAskLock(relay, listening, run);
  const point = history.Points[history.Index];
  const received = await Promise.all(answers);
  if (received.includes("open"))
    throw new Error(
      "Ob die Änderung gilt, ist offen: Der Server hat nicht geantwortet. Sieh mit outline nach, bevor du den Auftrag wiederholst.",
    );
  // Beschäftigt nimmt die Engine die Änderung erst danach zurück (common/apiBase.js checkLongActionCallback).
  const isTakenBack = received.includes("refused") && (api.isLongAction() || !isApplied(history, point));
  return isTakenBack ? undefined : value;
};
