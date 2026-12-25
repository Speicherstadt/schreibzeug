/**
 * Wendet eine Änderung an einem Kommentar so an, dass sie nur ändert, was sie geändert hat (#511). Die Engine
 * überträgt immer den ganzen Kommentar davor und danach und setzt ihn ein: Antworteten zwei im selben Moment,
 * blieb nur eine Antwort, und „Rückgängig“ nahm auch die späteren Antworten anderer weg. Beide Stände stehen
 * in der Änderung, auch in der von anderen; daraus ergibt sich, was dazukam und was wegfiel.
 */

/** Wie die Engine einen Kommentar überträgt: word und slide/Editor `CCommentData`, cell `asc_CCommentData`. */
export type CommentData = object;

/** Unter welchen Namen die Felder stehen, die hier gelesen werden. */
type Fields = { replies: string; id: string; userId: string; text: string; time: string; ooTime: string };

/** word/Editor/Comments.js (auch im PDF) und slide/Editor/Format/Comments.js `CCommentData`. */
const DOCUMENT_FIELDS: Fields = {
  replies: "m_aReplies",
  id: "m_sUserData",
  userId: "m_sUserId",
  text: "m_sText",
  time: "m_sTime",
  ooTime: "m_sOOTime",
};
/** cell/model/CellComment.js `asc_CCommentData`. */
const CELL_FIELDS: Fields = {
  replies: "aReplies",
  id: "m_sUserData",
  userId: "sUserId",
  text: "sText",
  time: "sTime",
  ooTime: "sOOTime",
};

const read = (data: CommentData, field: string): unknown => (data as Record<string, unknown>)[field];
const repliesOf = (data: CommentData, fields: Fields) => (read(data, fields.replies) ?? []) as CommentData[];
const timeOf = (reply: CommentData, fields: Fields) =>
  Number(read(reply, fields.ooTime) || read(reply, fields.time)) || 0;

/**
 * Die Antworten nach dem, woran man sie wiedererkennt: im PDF an ihrer Kennung, sonst an Person und Text, bei
 * gleichen an der wievielten. Nicht an der Zeit, die beim ersten Ändern einer geöffneten Datei neu geschrieben
 * wird (comments.ts writeEntry).
 */
const repliesByKey = (data: CommentData, fields: Fields): Map<string, CommentData> => {
  const keys = repliesOf(data, fields).map(
    (reply) =>
      read(reply, fields.id) || JSON.stringify([read(reply, fields.userId) ?? "", read(reply, fields.text)]),
  );
  return new Map(
    repliesOf(data, fields).map((reply, index) => [
      `${keys[index]} ${keys.slice(0, index).filter((key) => key === keys[index]).length}`,
      reply,
    ]),
  );
};

/**
 * Setzt eine Antwort vor die erste spätere, bei gleicher Zeit nach ihrem Schlüssel, damit die Reihenfolge bei
 * allen dieselbe ist.
 */
const insertByTime = (
  replies: [string, CommentData][],
  [key, reply]: [string, CommentData],
  fields: Fields,
): [string, CommentData][] => {
  const time = timeOf(reply, fields);
  const later = replies.findIndex(([otherKey, other]) => {
    const otherTime = timeOf(other, fields);
    return otherTime > time || (otherTime === time && otherKey > key);
  });
  const at = later < 0 ? replies.length : later;
  return [...replies.slice(0, at), [key, reply], ...replies.slice(at)];
};

/** `current` mit dem, was sich zwischen `from` und `to` geändert hat. */
const withChange = (
  current: CommentData,
  from: CommentData,
  to: CommentData,
  fields: Fields,
): CommentData => {
  const [before, after, now] = [from, to, current].map((data) => repliesByKey(data, fields)) as [
    Map<string, CommentData>,
    Map<string, CommentData>,
    Map<string, CommentData>,
  ];
  const kept = [...now].filter(([key]) => after.has(key) || !before.has(key));
  const added = [...after].filter(([key]) => !before.has(key) && !now.has(key));
  const changed = Object.entries(to).filter(
    ([field, value]) => typeof value !== "function" && value !== read(from, field),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(current)), current, Object.fromEntries(changed), {
    [fields.replies]: added
      .reduce((replies, entry) => insertByTime(replies, entry, fields), kept)
      .map(([, reply]) => reply),
  });
};

type ChangeApi = { asc_changeComment(...args: never[]): void };

/**
 * Ändert Kommentare, ohne ihre Sperre zu holen. Hält sie gerade jemand anderes, verwirft die Engine die Änderung
 * oder nimmt sie nach der Antwort des Relays zurück, beides ohne Hinweis: Die Antwort war weg (#511). Nötig ist
 * die Sperre nicht mehr, weil Änderungen anderer erhalten bleiben. `ask` ist die Methode, die sie holt, und
 * `granted`, was währenddessen an ihrer Stelle steht.
 */
const changeWithoutLock = <M extends string, F>(
  api: ChangeApi,
  asks: Record<M, F>,
  ask: M,
  granted: NoInfer<F>,
): void => {
  const change = api.asc_changeComment;
  api.asc_changeComment = (...args) => {
    const before = asks[ask];
    asks[ask] = granted as F;
    try {
      change.apply(api, args);
    } finally {
      asks[ask] = before;
    }
  };
};

/** word/Editor/Comments.js, slide und pdf: `Lock.Check` merkt das Objekt für die Anfrage vor. */
type LockWindow = { AscCommon: { CLock: { prototype: { Check(block: unknown): void } } } };

/** common/HistoryCommon.js `CChangesBaseProperty`; `Load`, für die Änderungen anderer, ruft `Redo`. */
export type PropertyChange = {
  Type: number;
  Class: object;
  Old?: CommentData;
  New?: CommentData;
  Undo(): void;
  Redo(): void;
  /** Ob die Änderung von anderen neben einer eigenen, noch nicht gesendeten gilt. */
  Merge(own: PropertyChange): boolean;
};

/** Der Teil von `AscDFH` (common/HistoryCommon.js), der die Klasse einer Änderung zu ihrer Art kennt. */
export type ChangesFactory = {
  changesFactory: Record<number, { prototype: PropertyChange }>;
};

const mergeChanges = (
  { changesFactory }: ChangesFactory,
  type: number,
  currentOf: (comment: object) => CommentData | undefined,
  /** Läuft, nachdem der Kommentar so eingesetzt ist. */
  onSet: (comment: object, data: CommentData) => void = () => {},
): void => {
  const change = changesFactory[type]?.prototype;
  if (!change) return;
  // Von zwei Änderungen am selben Kommentar behielte die Engine nur die eigene (common/CollaborativeEditingBase.js
  // private_AddOverallChange). In der Präsentation steht die Klasse auch für andere Arten von Änderungen.
  const isReplacing = ({ Type, Old, New }: PropertyChange) => Type === type && Old && New;
  const merge = change.Merge;
  change.Merge = function (own) {
    return isReplacing(this) && isReplacing(own) ? true : merge.call(this, own);
  };
  for (const [method, from, to] of [
    ["Undo", "New", "Old"],
    ["Redo", "Old", "New"],
  ] as const) {
    const run = change[method];
    change[method] = function () {
      const [before, after] = [this[from], this[to]];
      if (this.Type !== type || !before || !after) return run.call(this);
      const current = currentOf(this.Class);
      // Inzwischen gelöscht; im PDF legte die Engine den Kommentar sonst neu an.
      if (!current) return;
      const merged = withChange(current, before, after, DOCUMENT_FIELDS);
      this[to] = merged;
      try {
        run.call(this);
      } finally {
        this[to] = after;
      }
      onSet(this.Class, merged);
    };
  }
};

/** word und slide: die Art einer Kommentaränderung (common/HistoryCommon.js). */
export type CommentWindow = LockWindow & {
  AscDFH: ChangesFactory & { historyitem_Comment_Change: number };
};

/** Text und Präsentation: `CComment` hält seinen Stand in `Data` (word/Editor/CommentsChanges.js). */
export const mergeCommentChanges = ({ AscDFH, AscCommon }: CommentWindow, api: ChangeApi): void => {
  changeWithoutLock(api, AscCommon.CLock.prototype, "Check", () => {});
  mergeChanges(
    AscDFH,
    AscDFH.historyitem_Comment_Change,
    (comment) => (comment as { Data?: CommentData }).Data,
  );
};

type AnsweredAnnotation = {
  GetAscCommentData(): object | undefined;
  GetReplies(): { Id: string }[];
};

export type PdfCommentWindow = LockWindow & {
  AscDFH: ChangesFactory & { historyitem_Pdf_Annot_Comment_Data: number };
  AscCommon: { CCommentData: new () => { Read_FromAscCommentData(data: object): void } };
};

/** PDF: Der Stand ergibt sich aus der Anmerkung und ihren Antworten (pdf/src/history/annotsChanges.js). */
export const mergePdfCommentChanges = ({ AscDFH, AscCommon }: PdfCommentWindow, api: ChangeApi): void => {
  changeWithoutLock(api, AscCommon.CLock.prototype, "Check", () => {});
  mergeChanges(
    AscDFH,
    AscDFH.historyitem_Pdf_Annot_Comment_Data,
    (annotation) => {
      const data = (annotation as AnsweredAnnotation).GetAscCommentData();
      if (!data) return undefined;
      const current = new AscCommon.CCommentData();
      current.Read_FromAscCommentData(data);
      return current;
    },
    (annotation, data) => {
      // Eine Antwort für ganz vorn hängt die Engine hinten an (pdf/src/annotations/base.js AddReplyByCommentData).
      // Am Textfeld ist die erste der Kommentar selbst; er steht nicht in der Liste und bleibt vorn.
      const ids = repliesOf(data, DOCUMENT_FIELDS).map((reply) => read(reply, DOCUMENT_FIELDS.id));
      (annotation as AnsweredAnnotation).GetReplies().sort((a, b) => ids.indexOf(a.Id) - ids.indexOf(b.Id));
    },
  );
};

/** cell/model/UndoRedo.js `UndoRedoData_FromTo`. */
type CellChange = { from?: CommentData; to?: CommentData };
type CellCommentator = {
  findComment(id: unknown): CommentData | null;
  isLockedComment(comment: CommentData, answer: (isGranted: boolean) => void): void;
  Undo(type: number, data: CellChange): void;
  Redo(type: number, data: CellChange): void;
};

export type CellCommentWindow = {
  AscCH: { historyitem_Comment_Change: number };
  AscCommonExcel: { CCellCommentator: { prototype: CellCommentator } };
};

/** Tabelle: Sie wendet Änderungen an Kommentaren selbst an (cell/model/CellComment.js Undo, Redo). */
export const mergeCellCommentChanges = (
  { AscCH, AscCommonExcel }: CellCommentWindow,
  api: ChangeApi,
): void => {
  const commentator = AscCommonExcel.CCellCommentator.prototype;
  changeWithoutLock(
    api,
    commentator,
    "isLockedComment",
    (_comment: CommentData, answer: (isGranted: boolean) => void) => answer(true),
  );
  for (const [method, from, to] of [
    ["Undo", "to", "from"],
    ["Redo", "from", "to"],
  ] as const) {
    const run = commentator[method];
    commentator[method] = function (type, data) {
      const [before, after] = [data[from], data[to]];
      const isChange = type === AscCH.historyitem_Comment_Change && before && after;
      const current = isChange ? this.findComment(read(after, "nId")) : null;
      if (!before || !after || !current) return run.call(this, type, data);
      run.call(this, type, { ...data, [to]: withChange(current, before, after, CELL_FIELDS) });
    };
  }
};
