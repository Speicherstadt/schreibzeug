import type {
  CellCommentApi,
  CellEngineApi,
  CommentApi,
  CommentedSheet,
  EngineCommentData,
} from "./engine-types";
import type { Comment, CommentEntry } from "./state";

/**
 * Comments as data, and the commands on them. The engines keep a comment as asc_CCommentDataWord
 * (word/api.js) or asc_CCommentDataSlide (slide/api.js, the same fields) with two times: `Time`, local time written as if it were UTC, and `OOTime`, real
 * milliseconds since 1970. Reading and writing follows web-apps
 * (common/mobile/lib/controller/collaboration/Comments.jsx readSDKComment, onChangeComment).
 */

/** Minutes behind UTC (Date#getTimezoneOffset) in milliseconds: what turns `Time` into real time. */
export const timezoneOffsetMs = (date = new Date()): number => date.getTimezoneOffset() * 60_000;

const readTime = (data: EngineCommentData, offsetMs: number): number => {
  const ooTime = data.asc_getOnlyOfficeTime();
  if (ooTime) return Number.parseInt(ooTime, 10);
  const time = data.asc_getTime();
  return time ? Number.parseInt(time, 10) + offsetMs : 0;
};

const readEntry = (data: EngineCommentData, offsetMs: number): CommentEntry => {
  const tag = data.asc_getUserData();
  return {
    authorId: data.asc_getUserId(),
    author: data.asc_getUserName(),
    text: data.asc_getText(),
    time: readTime(data, offsetMs),
    ...(tag && { tag }),
  };
};

export const readComment = (id: string, data: EngineCommentData, offsetMs = timezoneOffsetMs()): Comment => ({
  id,
  ...readEntry(data, offsetMs),
  quote: data.asc_getQuoteText() ?? null,
  resolved: data.asc_getSolved(),
  guid: data.asc_getGuid(),
  replies: Array.from({ length: data.asc_getRepliesCount() }, (_, index) =>
    readEntry(data.asc_getReply(index), offsetMs),
  ),
});

export type CommentDataFactory = () => EngineCommentData;

const writeEntry = (data: EngineCommentData, entry: CommentEntry, offsetMs: number): EngineCommentData => {
  data.asc_putText(entry.text);
  data.asc_putTime(String(entry.time - offsetMs));
  data.asc_putOnlyOfficeTime(String(entry.time));
  data.asc_putUserId(entry.authorId);
  data.asc_putUserName(entry.author);
  if (entry.tag) data.asc_putUserData(entry.tag);
  return data;
};

/**
 * A whole comment as the engine takes it. asc_changeComment replaces the comment, so every change
 * (a reply, resolving) sends all of it again, replies included. Im PDF hält die Engine jeden Eintrag ohne
 * seine Kennung für neu: Die Notiz stand dann noch einmal als Antwort in der Datei, die Antworten
 * verkehrt herum (pdf/src/annotations/base.js EditCommentData, #405).
 */
export const writeComment = (
  create: CommentDataFactory,
  comment: Omit<Comment, "id">,
  offsetMs = timezoneOffsetMs(),
): EngineCommentData => {
  const data = writeEntry(create(), comment, offsetMs);
  if (comment.quote !== null) data.asc_putQuoteText(comment.quote);
  data.asc_putSolved(comment.resolved);
  if (comment.guid) data.asc_putGuid(comment.guid);
  for (const reply of comment.replies) data.asc_addReply(writeEntry(create(), reply, offsetMs));
  return data;
};

export type CommentAuthor = { id: string; name: string };

export type CommentCommands = {
  /**
   * Ein Kommentar zur Auswahl oder am Cursor. Gibt seine ID zurück, "" wenn die Engine sie nicht nennt, und
   * null, wenn sie ihn ablehnt: Der Text steht dann nirgends. Zu zweit kommt das im Textdokument erst, wenn der
   * Absatz frei ist (comment-lock.ts).
   */
  add: (text: string) => string | null | Promise<string | null>;
  /** Der Kommentar, der den Platz schon hat, wo es nur einen gibt (Tabelle: an der aktiven Zelle), sonst null. */
  existing: () => string | null;
  reply: (id: string, text: string) => void;
  setResolved: (id: string, resolved: boolean) => void;
  remove: (id: string) => void;
  /** Führt zur Stelle des Kommentars; in der Präsentation zu seiner Folie. */
  select: (id: string) => void;
};

type CommentedCell = { wb: { getWorksheet(): CommentedSheet } };

/**
 * Die ID des Kommentars an der aktiven Zelle, auch eines erledigten. Gefragt wie in addComment; asc_getCellInfo()
 * nennt ihn nicht, solange ein Diagramm oder Bild ausgewählt ist.
 */
export const commentOfCell = (api: CommentedCell): string | null => {
  const { model, cellCommentator } = api.wb.getWorksheet();
  const { col, row } = model.selectionRange.activeCell;
  return cellCommentator.getComment(col, row, false, true)?.asc_getId() ?? null;
};

/**
 * Die Aufrufe der Tabelle (cell/api.js asc_addComment): false heißt abgelehnt. Sonst nennt sie keine ID, und
 * wenn mehrere daran arbeiten, legt sie den Kommentar erst nach der Antwort des Servers an.
 */
export const cellCommentApi = (
  api: CellCommentApi & CommentedCell,
  isProtected = () => false,
): CommentApi => ({
  // Auf einem geschützten Blatt und auf einer Zelle, die schon einen hat, legt sie keinen an und sagt nichts
  // (cell/model/CellComment.js addComment).
  asc_addComment: (data) =>
    isProtected() || commentOfCell(api) !== null || api.asc_addComment(data) === false ? null : "",
  asc_changeComment: (id, data) => api.asc_changeComment(id, data),
  asc_removeComment: (id) => api.asc_removeComment(id),
  asc_selectComment: (id) => api.asc_selectComment(id),
});

export const createCommentCommands = (
  api: CommentApi,
  getComments: () => Comment[],
  author: CommentAuthor,
  create: CommentDataFactory,
  now: () => number = Date.now,
  /** Runs once a comment is there. */
  onAdded: () => void = () => {},
  /** Führt aus, was an einem Kommentar geschieht, sobald die Engine es annimmt (comment-wait.ts). */
  whenUnlocked: (run: () => void) => void = (run) => run(),
): Omit<CommentCommands, "add"> & { add: (text: string) => string | null } => {
  const entry = (text: string): CommentEntry => ({
    authorId: author.id,
    author: author.name,
    text: text.trim(),
    time: now(),
  });
  const find = (id: string) => getComments().find((candidate) => candidate.id === id);
  const change = (id: string, update: (comment: Comment) => Comment) => {
    const comment = find(id);
    if (comment) api.asc_changeComment(id, writeComment(create, update(comment)));
  };

  return {
    add: (text) => {
      const before = getComments();
      const told = api.asc_addComment(
        writeComment(create, { ...entry(text), quote: null, resolved: false, guid: "", replies: [] }),
      );
      // Präsentation und PDF geben auch bei einer Ablehnung undefined zurück, das PDF aber auch, wenn der Text
      // eine Antwort auf die ausgewählte Notiz wurde. Dann hat die Engine die Kommentare schon neu gemeldet.
      const id = told ?? (getComments() === before ? null : "");
      if (id !== null) onAdded();
      return id;
    },
    existing: () => null,
    reply: (id, text) => {
      const reply = entry(text);
      whenUnlocked(() => change(id, (comment) => ({ ...comment, replies: [...comment.replies, reply] })));
    },
    // Wer beim Warten noch einmal klickt, bekäme sonst einen zweiten Schritt, den „Rückgängig“ einzeln zurücknimmt.
    setResolved: (id, resolved) =>
      whenUnlocked(() => {
        if (find(id)?.resolved !== resolved) change(id, (comment) => ({ ...comment, resolved }));
      }),
    remove: (id) =>
      whenUnlocked(() => {
        if (find(id)) api.asc_removeComment(id);
      }),
    select: (id) => api.asc_selectComment(id),
  };
};

/**
 * Erledigte Kommentare markiert die Engine in ihren Zellen nicht, und zu dem, was sie nicht markiert,
 * springt sie auch nicht (cell/model/CellComment.js selectComment, _checkHidden). Für den Sprung zeigt
 * sie sie kurz. Nur für sie: `asc_showComments` zeichnet das Blatt neu, und die Zelle, die
 * `selectComment` eingefärbt hat, verlöre ihre Farbe (cell/view/WorkbookView.js showComments).
 */
export const selectingResolved = (
  api: Pick<CellEngineApi, "asc_showComments">,
  getComments: () => Comment[],
  commands: CommentCommands,
): CommentCommands => ({
  ...commands,
  select: (id) => {
    if (!getComments().find((comment) => comment.id === id)?.resolved) return commands.select(id);
    api.asc_showComments(true);
    commands.select(id);
    api.asc_showComments(false);
  },
});
