/**
 * Kommentieren zwei Personen im selben Moment dieselbe leere Zelle, hat sie zwei Kommentare; in die Datei passt nur
 * einer, der andere ging beim Speichern verloren (#566). Hier wird der zweite zur Antwort auf den ersten.
 *
 * Das tut allein, wer als Zweiter sendet. Am Relay speichert immer nur eine Person, und vor dem Senden kommt alles
 * Fremde an (#417): Trifft ein fremder Kommentar auf einen eigenen, der noch nicht gesendet ist, ist der eigene der
 * zweite. Anlegen, Entfernen und Antworten gehen dann zusammen hinaus. Nur wenn die Engine für das Fremde erst eine
 * Schrift lädt, sendet sie das Anlegen schon vorher, und die anderen sehen kurz zwei.
 */

/** cell/model/CellComment.js `asc_CCommentData`. */
type CellComment = {
  nCol: number;
  nRow: number;
  bDocument: boolean;
  aReplies: CellComment[];
  /** Lage und Größe des Felds am Blatt; ohne sie kommt der Kommentar nicht in die Datei. */
  coords: object | null;
  asc_getId(): string;
  asc_addReply(reply: CellComment): void;
  clone(): CellComment;
};

/** cell/model/CellComment.js `CCellCommentator`: `withoutLock`, weil hier nichts auf das Relay warten darf. */
type Commentator = {
  removeComment(id: string, isSilent: boolean, withoutLock: boolean): void;
  changeComment(
    id: string,
    comment: CellComment,
    changesPlace: boolean,
    isSilent: boolean,
    withoutLock: boolean,
  ): void;
};

/** cell/model/Workbook.js */
type Workbook = {
  aWorksheets: { index: number; aComments: CellComment[] }[];
  /** Eigene Schritte, die beim nächsten Senden mitgehen. */
  aCollaborativeActions: {
    Class: unknown;
    Type: number;
    /** Beim Anlegen der Kommentar selbst, beim Ändern beide Stände. */
    Data: Partial<CellComment> & { from?: CellComment; to?: CellComment };
  }[][];
  oApi: { wb: { getWorksheet(index: number): { cellCommentator: Commentator } } | null };
  /** Spielt Änderungen anderer ein und ruft dann `done`; gesendet wird erst danach. */
  DeserializeHistory(changes: unknown[], done: (() => void) | null, color: unknown): void;
};

export type SameCellWindow = {
  AscCH: { historyitem_Comment_Add: number; historyitem_Comment_Change: number };
  AscCommonExcel: { Workbook: { prototype: Workbook }; g_oUndoRedoComment: unknown };
};

/** Der zweite Kommentar mit seinen Antworten als Antworten auf den ersten. */
const asReplies = (first: CellComment, second: CellComment): CellComment => {
  const joined = first.clone();
  const { aReplies } = second;
  const question = second.clone();
  question.aReplies = [];
  for (const reply of [question, ...aReplies.map((each) => each.clone())]) joined.asc_addReply(reply);
  return joined;
};

/**
 * Die Kennungen der eigenen Kommentare, die neu auf ihrer Zelle sind und noch nicht gesendet. Verschieben legt sie
 * neu an, Sortieren ändert ihren Platz (cell/model/CellComment.js moveRangeComments, sortComments).
 */
const unsentOf = (workbook: Workbook, { AscCH, AscCommonExcel }: SameCellWindow) =>
  new Set(
    workbook.aCollaborativeActions.flat().flatMap(({ Class, Type, Data }) => {
      if (Class !== AscCommonExcel.g_oUndoRedoComment) return [];
      if (Type === AscCH.historyitem_Comment_Add) return [Data.asc_getId?.()];
      const { from, to } = Type === AscCH.historyitem_Comment_Change ? Data : {};
      return from && to && (from.nCol !== to.nCol || from.nRow !== to.nRow) ? [to.asc_getId()] : [];
    }),
  );

const joinUnsent = (workbook: Workbook, unsent: ReturnType<typeof unsentOf>): void => {
  if (unsent.size === 0) return;
  for (const { index, aComments } of workbook.aWorksheets)
    for (const own of aComments.filter((comment) => !comment.bDocument && unsent.has(comment.asc_getId()))) {
      const first = aComments.find(
        (other) =>
          !other.bDocument &&
          other.nCol === own.nCol &&
          other.nRow === own.nRow &&
          !unsent.has(other.asc_getId()),
      );
      const commentator = workbook.oApi.wb?.getWorksheet(index).cellCommentator;
      if (!first || !commentator) continue;
      // Die Maße des fremden kamen als eigene Änderung und gingen an den ersten Kommentar der Zelle, den eigenen
      // (cell/model/CellComment.js Redo).
      first.coords ??= own.coords;
      const joined = asReplies(first, own);
      commentator.removeComment(own.asc_getId(), false, true);
      commentator.changeComment(first.asc_getId(), joined, false, false, true);
    }
};

export const joinCommentsOnSameCell = (win: SameCellWindow): void => {
  const workbook = win.AscCommonExcel.Workbook.prototype;
  const { DeserializeHistory } = workbook;
  workbook.DeserializeHistory = function (changes, done, color) {
    if (changes.length === 0) return DeserializeHistory.call(this, changes, done, color);
    // `done` kommt sofort oder erst, wenn Schriften geladen sind. Dann hat die Engine inzwischen gesendet und
    // weiß nicht mehr, was ungesendet war (cell/api.js _onSaveCallbackInner); gefragt wird deshalb vorher.
    const seen: { unsent?: ReturnType<typeof unsentOf> } = {};
    const remember = () => {
      seen.unsent ??= unsentOf(this, win);
      return seen.unsent;
    };
    DeserializeHistory.call(
      this,
      changes,
      () => {
        joinUnsent(this, remember());
        done?.();
      },
      color,
    );
    remember();
  };
};
