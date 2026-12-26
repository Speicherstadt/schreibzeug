import { behindHeldInput, hasHeldInput } from "./held-commands";
import { isTextLocked } from "./locked-text";
import { createLockAnswers, type LockRelay, type LockWindow } from "./paragraph-locks";
import type { Answer } from "./relay-lock";

/*
 * Kommentare auf einem Wort, zu zweit (#502).
 *
 * Für die Marken teilt die Engine den Lauf am Wort: Sie fügt eine Kopie von allem dahinter ein und nimmt es aus dem
 * Lauf heraus (word/Editor/Run.js Split2). Auf die Sperre des Absatzes wartet sie dabei nicht (word/api.js
 * asc_addComment, `DontLockInFastMode`). Teilen zwei zugleich, kommen zwei Kopien ins Dokument, heraus geht der
 * Text aber nur einmal.
 *
 * Deshalb holt der Editor hier zuerst die Sperre und kommentiert danach. Das Relay gibt sie in derselben Nachricht
 * frei, in der es die Änderung weitergibt; wer als Zweites kommentiert, teilt also, was schon geteilt ist.
 */

/** Wie oft nachgesehen wird, ob der Absatz wieder frei ist; die Engine meldet es nicht immer. */
const FREE_AGAIN_MS = 40;

/** So lange wartet ein Kommentar höchstens, wie Getipptes (locked-text.ts); danach bleibt sein Text im Feld. */
const WAIT_LIMIT_MS = 10_000;

/** word/Editor/Document.js `CDocument`, so weit es diese Datei braucht. */
export type CommentedDocument = {
  /** Ob die Stelle Marken bekommt und die Engine dafür teilt; sonst gilt der Kommentar dem ganzen Dokument. */
  CanAddComment(): boolean;
  IsEditCommentsMode(): boolean;
  /** „Endgültig“ und „Original“ in der Änderungsverfolgung. */
  IsViewModeInReview?(): boolean;
  /** Die Vorschau eines Serienbriefs. */
  Is_MailMergePreviewResult?(): boolean;
  /** Mit `onAnswer` fragt die Engine erst und meldet dann, ob gesperrt ist. */
  Document_Is_SelectionLocked(
    type: number,
    data: null,
    isFreeInFastMode: false,
    ignoreCanEdit: boolean,
    onAnswer: (isLocked: boolean) => void,
  ): boolean;
};

type CommentedApi = {
  isViewMode: boolean;
  /** Ob die Verbindung zum Relay fehlt. */
  isActionWithRestriction(): boolean;
  CoAuthoringApi: LockRelay;
  WordControl: { m_oLogicDocument: CommentedDocument };
};

/** Aus dem Rahmen des Texteditors (WordWindow). */
export type CommentLockWindow = {
  AscCommon: Omit<LockWindow["AscCommon"], "CollaborativeEditing"> & {
    changestype_Paragraph_Content: number;
    CollaborativeEditing?: LockWindow["AscCommon"]["CollaborativeEditing"] & {
      /** common/CollaborativeEditingBase.js: ob gerade mehrere daran arbeiten. */
      isCollaboration(): boolean;
      Get_GlobalLock(): boolean;
    };
  };
};

/** Je Editor: ob ein Kommentar auf seine Sperre wartet, und was danach geschieht. */
const waitingIn = new WeakMap<object, { isWaiting: boolean; onDone: () => void }>();
const waitingOf = (api: object) => {
  const waiting = waitingIn.get(api) ?? { isWaiting: false, onDone: () => {} };
  waitingIn.set(api, waiting);
  return waiting;
};

/**
 * Ob gerade ein Kommentar wartet. Eingaben und Klicks warten dann mit (held-input.ts), sonst säße er dort, wo der
 * Cursor inzwischen ist; `onDone` holt sie nach.
 */
export const followComment = (api: object, onDone: () => void): (() => boolean) => {
  const waiting = waitingOf(api);
  waiting.onDone = onDone;
  return () => waiting.isWaiting;
};

/**
 * Fragt nach der Sperre an der Auswahl; `onAnswer` kommt auch sofort, wenn die Engine sie schon kennt. `isAsked`: ob
 * sie dafür das Relay gefragt hat.
 */
const askForPlace = (
  common: CommentLockWindow["AscCommon"] & LockWindow["AscCommon"],
  api: CommentedApi,
  onAnswer: (isLocked: boolean, isAsked: boolean) => void,
): void => {
  const state = { isAsked: false };
  const { CoAuthoringApi: relay } = api;
  const text = api.WordControl.m_oLogicDocument;
  const { holdsOther, keepGranted } = createLockAnswers(common, relay);
  const { askLock } = relay;
  relay.askLock = (ids, answer) => {
    state.isAsked = true;
    const onReply: Answer = (result) => {
      const { error } = (result ?? {}) as { error?: unknown };
      const refusal = error ? result : holdsOther(ids) && { error: "comment-lock" };
      // Die weiteren Absätze derselben Antwort liest die Engine erst danach.
      if (refusal) queueMicrotask(() => keepGranted(ids));
      answer?.(refusal || result);
    };
    askLock.call(relay, ids, onReply);
  };
  try {
    text.Document_Is_SelectionLocked(
      common.changestype_Paragraph_Content,
      null,
      false,
      text.IsEditCommentsMode(),
      (isLocked) => onAnswer(isLocked, state.isAsked),
    );
  } finally {
    relay.askLock = askLock;
  }
};

/** Hier hält die Engine ihre Sperre, solange die Ansicht gilt, nicht nur einen Moment (word/Editor/Document.js). */
const isPreview = (text: CommentedDocument): boolean =>
  text.IsViewModeInReview?.() === true || text.Is_MailMergePreviewResult?.() === true;

/**
 * Legt mit `add` einen Kommentar an, zu zweit erst mit der Sperre seiner Stelle. Allein und wo die Engine nichts
 * teilt, geschieht es sofort, ebenso ohne Verbindung und in einer Vorschau: Dort lehnt sie ihn ab. Nimmt sie nur einen
 * Moment nichts an, etwa gleich nach einem Beitritt, wartet er auch darauf, hinter allem, was davor getippt wurde.
 */
export const addWithLock = (
  { AscCommon: common }: CommentLockWindow,
  api: CommentedApi,
  add: () => string | null,
): string | null | Promise<string | null> => {
  const { CollaborativeEditing: editing } = common;
  const text = api.WordControl.m_oLogicDocument;
  const isClosed = () => api.isViewMode || api.isActionWithRestriction() || isPreview(text);
  if (!editing?.isCollaboration() || isClosed()) return add();
  const isHeld = hasHeldInput(api) || editing.Get_GlobalLock();
  if (!isHeld && !text.CanAddComment()) return add();

  const waiting = waitingOf(api);
  return new Promise((resolve, reject) => {
    const state = { isDone: false };
    const finish = (run: () => string | null) => {
      if (state.isDone) return;
      state.isDone = true;
      clearTimeout(limit);
      try {
        resolve(run());
      } catch (error) {
        reject(error);
      } finally {
        waiting.isWaiting = false;
        queueMicrotask(waiting.onDone);
      }
    };
    // Ab dem Klick: Ohne Verbindung fällt weg, was in der Schlange steht, und niemand riefe `attempt`.
    const limit = setTimeout(() => finish(() => null), WAIT_LIMIT_MS);
    const later = () => setTimeout(attempt, FREE_AGAIN_MS);
    const attempt = () => {
      if (state.isDone) return;
      if (isClosed()) return finish(() => null);
      if (editing.Get_GlobalLock()) return later();
      if (!text.CanAddComment()) return finish(add);
      askForPlace({ ...common, CollaborativeEditing: editing }, api, (isLocked, isAsked) => {
        // Sonst ist die Stelle selbst gesperrt, etwa ein Inhaltssteuerelement, und Warten hilft nicht.
        const isTemporary = isAsked || editing.Get_GlobalLock() || isTextLocked(api, "text");
        if (isLocked && isTemporary) later();
        else finish(add);
      });
    };
    behindHeldInput(api, editing.Get_GlobalLock(), () => {
      if (state.isDone) return;
      waiting.isWaiting = true;
      attempt();
    });
  });
};
