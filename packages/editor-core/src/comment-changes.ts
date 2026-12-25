/**
 * Wendet eine Änderung an einem Kommentar so an, dass sie nur ändert, was sie geändert hat (#511). Die Engine
 * überträgt immer den ganzen Kommentar davor und danach und setzt ihn ein: Antworteten zwei im selben Moment,
 * blieb nur eine Antwort, und „Rückgängig“ nahm auch die späteren Antworten anderer weg. Beide Stände stehen
 * in der Änderung, auch in der von anderen; daraus ergibt sich, was dazukam und was wegfiel.
 *
 * Damit am Ende bei allen dasselbe steht, zählt die Reihenfolge am Relay: Eine Änderung von anderen kommt unter
 * die eigenen, die noch nicht gesendet sind. Nach der Uhrzeit ginge es nicht, die Uhren gehen verschieden.
 */

/** Wie die Engine einen Kommentar überträgt: word und slide/Editor `CCommentData`, cell `asc_CCommentData`. */
export type CommentData = object;

/** Unter welchen Namen die Felder stehen, die hier gelesen werden. */
type Fields = { replies: string; id: string; userId: string; text: string };

/** word/Editor/Comments.js (auch im PDF) und slide/Editor/Format/Comments.js `CCommentData`. */
const DOCUMENT_FIELDS: Fields = {
  replies: "m_aReplies",
  id: "m_sUserData",
  userId: "m_sUserId",
  text: "m_sText",
};
/** cell/model/CellComment.js `asc_CCommentData`. */
const CELL_FIELDS: Fields = { replies: "aReplies", id: "m_sUserData", userId: "sUserId", text: "sText" };

const read = (data: CommentData, field: string): unknown => (data as Record<string, unknown>)[field];
const repliesOf = (data: CommentData, fields: Fields) => (read(data, fields.replies) ?? []) as CommentData[];

/**
 * Die Antworten nach dem, woran man sie wiedererkennt: im PDF an ihrer Kennung, sonst an Person und Text, bei
 * gleichen an der wievielten. Nicht an der Zeit, die beim ersten Ändern einer geöffneten Datei neu geschrieben
 * wird (comments.ts writeEntry).
 */
const repliesByKey = (data: CommentData, fields: Fields): Map<string, CommentData> => {
  const seen = new Map<unknown, number>();
  return new Map(
    repliesOf(data, fields).map((reply) => {
      const key =
        read(reply, fields.id) ||
        JSON.stringify([read(reply, fields.userId) ?? "", read(reply, fields.text)]);
      const count = seen.get(key) ?? 0;
      seen.set(key, count + 1);
      return [`${key} ${count}`, reply];
    }),
  );
};

/** Ein Schritt mit beiden Ständen. */
type Step = { from: CommentData; to: CommentData };
const reversed = ({ from, to }: Step): Step => ({ from: to, to: from });

/** `current` mit dem, was sich in dem Schritt geändert hat; neue Antworten kommen ans Ende. */
const withStep = (current: CommentData, { from, to }: Step, fields: Fields): CommentData => {
  const [before, after] = [repliesByKey(from, fields), repliesByKey(to, fields)];
  const now = repliesByKey(current, fields);
  const kept = [...now].filter(([key]) => after.has(key) || !before.has(key));
  const added = [...after].filter(([key]) => !before.has(key) && !now.has(key));
  const changed = Object.entries(to).filter(
    ([field, value]) => typeof value !== "function" && value !== read(from, field),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(current)), current, Object.fromEntries(changed), {
    [fields.replies]: [...kept, ...added].map(([, reply]) => reply),
  });
};

/** Wie `withStep`, aber unter den eigenen Schritten, die noch nicht gesendet sind. */
const withStepBelow = (current: CommentData, step: Step, unsent: Step[], fields: Fields): CommentData => {
  const sent = unsent.reduceRight((data, own) => withStep(data, reversed(own), fields), current);
  return unsent.reduce((data, own) => withStep(data, own, fields), withStep(sent, step, fields));
};

type ChangeApi = { asc_changeComment(...args: never[]): void };
type CellApi = ChangeApi & {
  asc_addComment(...args: never[]): unknown;
  asc_removeComment(...args: never[]): void;
};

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
  api.asc_changeComment = withoutLock(api, api.asc_changeComment, asks, ask, granted);
};

/** `run`, während `granted` an der Stelle der Methode steht, die eine Sperre holt. */
const withoutLock =
  <M extends string, F, A extends never[], R>(
    api: object,
    run: (...args: A) => R,
    asks: Record<M, F>,
    ask: M,
    granted: NoInfer<F>,
  ) =>
  (...args: A): R => {
    const before = asks[ask];
    asks[ask] = granted as F;
    try {
      return run.apply(api, args);
    } finally {
      asks[ask] = before;
    }
  };

/** word/Editor/Comments.js und slide: `Lock.Check` merkt das Objekt für die Anfrage vor. */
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
  /** Zu einer Änderung von anderen die eigenen am selben Kommentar, die noch nicht gesendet sind. */
  const unsent = new WeakMap<PropertyChange, Step[]>();
  /** Die eigenen, die gerade zurückgenommen sind. */
  const undone = new WeakSet<PropertyChange>();
  const merge = change.Merge;
  // Damit fragt die Engine vor dem Einspielen für jede eigene, ob die fremde daneben gilt; am selben Kommentar
  // behielte sie nur die eigene (common/CollaborativeEditingBase.js private_AddOverallChange). In der
  // Präsentation steht die Klasse auch für andere Arten von Änderungen. Ohne `New` ist es im PDF ein Löschen: Das
  // fremde gilt, nach dem eigenen gilt keine fremde Änderung mehr. Zu zweit nennt die Engine auch die
  // zurückgenommenen (private_CollectOwnChanges); als ungesendet gezählt, kämen sie hier wieder.
  change.Merge = function (own) {
    if (undone.has(own)) return true;
    const isSame = this.Type === type && own.Type === type && this.Class === own.Class;
    if (!isSame || !this.Old || !own.Old || !own.New) return merge.call(this, own);
    unsent.set(this, [...(unsent.get(this) ?? []), { from: own.Old, to: own.New }]);
    return true;
  };
  for (const [method, from, to] of [
    ["Undo", "New", "Old"],
    ["Redo", "Old", "New"],
  ] as const) {
    const run = change[method];
    change[method] = function () {
      if (method === "Undo") undone.add(this);
      else undone.delete(this);
      const [before, after] = [this[from], this[to]];
      if (this.Type !== type || !before || !after) return run.call(this);
      const current = currentOf(this.Class);
      // Inzwischen gelöscht; im PDF legte die Engine den Kommentar sonst neu an.
      if (!current) return;
      const step = { from: before, to: after };
      const merged = withStepBelow(current, step, unsent.get(this) ?? [], DOCUMENT_FIELDS);
      unsent.delete(this);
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

export type PdfCommentWindow = {
  AscDFH: ChangesFactory & { historyitem_Pdf_Annot_Comment_Data: number };
  AscCommon: { CCommentData: new () => { Read_FromAscCommentData(data: object): void } };
};

/**
 * PDF: Der Stand ergibt sich aus der Anmerkung und ihren Antworten (pdf/src/history/annotsChanges.js). Nach der
 * Sperre fragt die Engine hier nicht: Sie sucht die Anmerkung zu jedem Zeichen der Kennung und findet keine
 * (pdf/api.js asc_changeComment, pdf/src/document.js Document_Is_SelectionLocked).
 */
export const mergePdfCommentChanges = ({ AscDFH, AscCommon }: PdfCommentWindow): void => {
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
      const places = new Map(
        repliesOf(data, DOCUMENT_FIELDS).map((reply, index) => [read(reply, DOCUMENT_FIELDS.id), index]),
      );
      const placeOf = ({ Id }: { Id: string }) => places.get(Id) ?? -1;
      (annotation as AnsweredAnnotation).GetReplies().sort((a, b) => placeOf(a) - placeOf(b));
    },
  );
};

/** cell/model/UndoRedo.js `UndoRedoData_FromTo`. */
type CellChange = {
  from?: CommentData;
  to?: CommentData;
  /** Beim Anlegen und Entfernen ist es der Kommentar selbst. */
  nId?: string;
};
/** cell/model/Workbook.js DeserializeHistory. */
type CellWorkbook = {
  /** Ob gerade Änderungen von anderen eingespielt werden. */
  bCollaborativeChanges: boolean;
  /** Die eigenen, die beim nächsten Senden mitgehen. */
  aCollaborativeActions: { Class: unknown; Type: number; Data: CellChange }[][];
};
type CellCommentator = {
  model: { workbook: CellWorkbook };
  findComment(id: unknown): CommentData | null;
  isLockedComment(comment: CommentData, answer: (isGranted: boolean) => void): void;
  Undo(type: number, data: CellChange): void;
  Redo(type: number, data: CellChange): void;
};

export type CellCommentWindow = {
  AscCH: {
    historyitem_Comment_Add: number;
    historyitem_Comment_Remove: number;
    historyitem_Comment_Change: number;
  };
  AscCommonExcel: { CCellCommentator: { prototype: CellCommentator }; g_oUndoRedoComment: unknown };
};

/**
 * Die eigenen Schritte an diesem Kommentar, die noch nicht gesendet sind, solange Änderungen von anderen
 * eingespielt werden.
 */
const unsentInCell = (
  { bCollaborativeChanges, aCollaborativeActions }: CellWorkbook,
  { AscCH, AscCommonExcel }: CellCommentWindow,
  id: unknown,
): Step[] =>
  (bCollaborativeChanges ? aCollaborativeActions : []).flat().flatMap(({ Class, Type, Data }) => {
    const isChange = Class === AscCommonExcel.g_oUndoRedoComment && Type === AscCH.historyitem_Comment_Change;
    if (!isChange || !Data.from || !Data.to || read(Data.to, "nId") !== id) return [];
    return [{ from: Data.from, to: Data.to }];
  });

/** Tabelle: Sie wendet Änderungen an Kommentaren selbst an (cell/model/CellComment.js Undo, Redo). */
export const mergeCellCommentChanges = (win: CellCommentWindow, api: CellApi): void => {
  const { AscCH, AscCommonExcel } = win;
  const commentator = AscCommonExcel.CCellCommentator.prototype;
  const granted = (_comment: CommentData, answer: (isGranted: boolean) => void) => answer(true);
  changeWithoutLock(api, commentator, "isLockedComment", granted);
  // Ein neuer Kommentar holt die Sperre für seine eigene, neue Kennung, die niemand sonst halten kann. Kam die
  // Antwort nicht, war er weg; kam sie spät, legte ein zweiter Versuch noch einen auf die Zelle (#566).
  api.asc_addComment = withoutLock(api, api.asc_addComment, commentator, "isLockedComment", granted);
  // Auch Löschen gleich: Käme die Antwort erst nach einem fremden Kommentar auf der Zelle, wäre der eigene schon
  // dessen Antwort und bliebe stehen (comment-same-cell.ts).
  api.asc_removeComment = withoutLock(api, api.asc_removeComment, commentator, "isLockedComment", granted);
  for (const [method, from, to, brings] of [
    ["Undo", "to", "from", AscCH.historyitem_Comment_Remove],
    ["Redo", "from", "to", AscCH.historyitem_Comment_Add],
  ] as const) {
    const run = commentator[method];
    commentator[method] = function (type, data) {
      // Löschen zwei denselben, was ohne Sperre geht, und nehmen es beide zurück, stünde er sonst zweimal da.
      if (type === brings && this.findComment(data.nId)) return;
      const [before, after] = [data[from], data[to]];
      const isChange = type === AscCH.historyitem_Comment_Change && before && after;
      const id = isChange && read(after, "nId");
      const current = isChange ? this.findComment(id) : null;
      if (!before || !after || !current) return run.call(this, type, data);
      const unsent = unsentInCell(this.model.workbook, win, id);
      const merged = withStepBelow(current, { from: before, to: after }, unsent, CELL_FIELDS);
      run.call(this, type, { ...data, [to]: merged });
    };
  }
};
