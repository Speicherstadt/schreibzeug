import {
  type ApplyStep,
  type ChangesFactory,
  type CommentData,
  copyWith,
  DOCUMENT_FIELDS,
  mergeChanges,
  read,
  repliesOf,
  type State,
  withStep,
} from "./comment-changes";
import type { PdfAnswered, PdfCommentData } from "./pdf-note-types";
import { unrecorded } from "./pdf-notes";
import type { PdfWindow } from "./pdf-types";

/**
 * Änderungen an einem Kommentar im PDF. Anders als sonst hängt er an einer Anmerkung, die es schon gibt: Zwei können
 * sie im selben Moment zum ersten Mal kommentieren, und sie hat nur Platz für einen Text (#635). Der zweite in der
 * Reihenfolge des Relays wird deshalb zur Antwort auf den ersten. Nimmt jemand den ersten zurück oder löscht ihn,
 * ohne den zweiten zu kennen, rückt der zweite an seine Stelle. Nur wo schon ein leerer Text war (#542), bleibt er
 * nach dem „Rückgängig“ des ersten eine Antwort darunter.
 */

const { id: ID, replies: REPLIES, userId: USER, text: TEXT } = DOCUMENT_FIELDS;
const TIME = "m_sOOTime";

/** Beginnt die Kennung eines Kommentars, der zur Antwort auf einen gleichzeitigen wurde. */
const SECOND = "second-";
const idOf = (data: CommentData) => String(read(data, ID) ?? "");

/** Eine kurze Zahl für einen Text: Er selbst wäre als Kennung zu lang, sie kommt in die Datei. */
const hashOf = (text: string): number =>
  Array.from(text).reduce((hash, char) => (hash * 31 + (char.codePointAt(0) ?? 0)) | 0, 0);

/**
 * Wer ihn geschrieben hat. Fehlt das, wie in Dateien aus anderen Programmen, nennt die Engine undefined, überträgt
 * „undefined“ (common/Drawings/Metafile.js WriteString2), und die Liste nennt "".
 */
const personOf = (data: CommentData): unknown => {
  const person = read(data, USER);
  return person === "undefined" ? undefined : person || undefined;
};
/** Mit einer fehlenden Person immer gleich: Sonst gälte sie als geändert und stünde als „undefined“ in der Datei. */
const withPerson = (data: State): State => data && copyWith(data, { [USER]: personOf(data) });

/**
 * Die Kennung, die ein Kommentar als Antwort hat, bei allen dieselbe. An einer Form heißt er sonst wie sie, dort
 * unterscheiden ihn Person, Zeit und Text, denn dieselbe Person kann zwei Fenster offen haben; am Textfeld hat er
 * eine eigene. Eine fehlende Zeit ist "" oder, nach der ersten Antwort, "0" (comments.ts writeEntry).
 */
const secondId = (data: CommentData, annotationId: string): string => {
  const id = idOf(data);
  if (id.startsWith(SECOND)) return id;
  if (id !== annotationId) return SECOND + id;
  return `${SECOND}${personOf(data)}-${Number(read(data, TIME)) || 0}-${hashOf(String(read(data, TEXT)))}`;
};

const without = (replies: CommentData[], gone: string[]) => {
  const ids = new Set(gone);
  return replies.filter((reply) => !ids.has(idOf(reply)));
};

/** Legt den Kommentar an; gibt es schon einen, als Antwort darauf. */
const added = (current: State, comment: CommentData, annotationId: string): CommentData => {
  if (!current) return comment;
  const replies = repliesOf(current, DOCUMENT_FIELDS);
  const known = [secondId(current, annotationId), ...replies.map(idOf)];
  const first = copyWith(comment, { [ID]: secondId(comment, annotationId), [REPLIES]: [] });
  const thread = [first, ...repliesOf(comment, DOCUMENT_FIELDS)];
  return copyWith(current, { [REPLIES]: [...replies, ...without(thread, known)] });
};

/** Entfernt den Kommentar mit seinen Antworten; ein gleichzeitiger zweiter rückt mit denen nach ihm an seine Stelle. */
const removed = (current: State, comment: CommentData, annotationId: string): State => {
  if (!current) return undefined;
  const gone = [secondId(comment, annotationId), ...repliesOf(comment, DOCUMENT_FIELDS).map(idOf)];
  const replies = without(repliesOf(current, DOCUMENT_FIELDS), gone);
  if (!gone.includes(secondId(current, annotationId))) return copyWith(current, { [REPLIES]: replies });
  const next = replies.find((reply) => idOf(reply).startsWith(SECOND));
  return (
    next &&
    copyWith(next, {
      [ID]: idOf(current) === annotationId ? annotationId : idOf(next),
      [REPLIES]: replies.slice(replies.indexOf(next) + 1),
      m_sQuoteText: read(current, "m_sQuoteText"),
      m_bSolved: read(current, "m_bSolved"),
    })
  );
};

/**
 * Ob jemand den leeren Text mit allen Antworten gelöscht hat, zu dem jemand den ersten Kommentar schrieb. Nur an einer
 * Form: Eine Notiz verschwindet dabei ganz (pdf/src/document.js RemoveComment).
 */
const isThreadGone = (current: CommentData, empty: CommentData): boolean => {
  const now = new Set(repliesOf(current, DOCUMENT_FIELDS).map(idOf));
  const answers = repliesOf(empty, DOCUMENT_FIELDS);
  return answers.length > 0 && !answers.some((answer) => now.has(idOf(answer)));
};

/** Wendet einen Schritt auf den Kommentar dieser Anmerkung an. */
export const applyToAnnotation =
  (annotationId: string, isNote = false): ApplyStep<State> =>
  (current, step) => {
    const [from, to] = [withPerson(step.from), withPerson(step.to)];
    if (from && to) {
      // Der erste Kommentar an einem leeren Text (#542) ändert ihn; neben einem gleichzeitigen kommt er wie an einer
      // Form als Antwort dazu und geht beim „Rückgängig“ wieder. Hat jemand das Gespräch inzwischen gelöscht, entsteht
      // er neu. Antworten, die er schon vorfand, bringt er nicht noch einmal.
      const [hadText, hasText] = [read(from, TEXT), read(to, TEXT)];
      if (!hadText && hasText && (!current || read(current, TEXT))) {
        const found = repliesOf(from, DOCUMENT_FIELDS).map(idOf);
        const own = without(repliesOf(to, DOCUMENT_FIELDS), found);
        return added(current, copyWith(to, { [REPLIES]: own }), annotationId);
      }
      if (hadText && !hasText && current) {
        const isOther = secondId(current, annotationId) !== secondId(from, annotationId);
        if (isOther || (!isNote && isThreadGone(current, to)))
          return removed(current, copyWith(from, { [REPLIES]: [] }), annotationId);
      }
      // Eine Antwort schreibt eine fehlende Zeit als "0"; am heutigen Kommentar, vielleicht einem anderen, gilt seine.
      const isSame = secondId(from, annotationId) === secondId(to, annotationId);
      const after = isSame ? copyWith(to, { [TIME]: read(from, TIME) }) : to;
      return current && withStep(current, { from, to: after }, DOCUMENT_FIELDS);
    }
    if (to) return added(current, to, annotationId);
    return from ? removed(current, from, annotationId) : current;
  };

export type PdfCommentWindow = {
  AscDFH: ChangesFactory & { historyitem_Pdf_Annot_Comment_Data: number };
  AscCommon: { CCommentData: new () => { Read_FromAscCommentData(data: object): void } };
};

/**
 * Setzt einen anderen Kommentar an die Stelle des ersten. Die Engine nimmt sonst Person und Zeit nur mit einem
 * anderen Text und schreibt ihn am Textfeld in die erste Antwort, die sie findet (pdf/src/annotations/base.js
 * EditCommentData).
 */
const replaceFirst = (annotation: PdfAnswered, from: CommentData, data: PdfCommentData): void => {
  if (annotation.IsUseContentAsComment()) {
    // Einen leeren Text ersetzt sie samt Person und Zeit; bis dahin steht hier noch, wer die Form angelegt hat
    // (pdf-notes.ts removeTextWithComment).
    if (!read(from, TEXT)) return;
    annotation.SetModDate(data.m_sOOTime);
    annotation.SetAuthor(data.m_sUserName);
    annotation.SetUserId(data.m_sUserId);
    return;
  }
  const replies = annotation.GetReplies();
  if (replies.length === 0 || replies.some(({ Id }) => Id === data.m_sUserData)) return;
  annotation.AddReplyByCommentData(data);
  replies.unshift(...replies.splice(-1));
};

/**
 * PDF: Der Stand ergibt sich aus der Anmerkung und ihren Antworten (pdf/src/history/annotsChanges.js). Nach der
 * Sperre fragt die Engine hier nicht: Sie sucht die Anmerkung zu jedem Zeichen der Kennung und findet keine
 * (pdf/api.js asc_changeComment, pdf/src/document.js Document_Is_SelectionLocked).
 */
export const mergePdfCommentChanges = (win: PdfCommentWindow & Pick<PdfWindow, "AscCommon">): void => {
  const { AscDFH, AscCommon } = win;
  mergeChanges(AscDFH, AscDFH.historyitem_Pdf_Annot_Comment_Data, {
    currentOf: (annotation) => {
      const data = (annotation as PdfAnswered).GetAscCommentData();
      if (!data) return undefined;
      const current = new AscCommon.CCommentData();
      current.Read_FromAscCommentData(data);
      return current;
    },
    applyTo: (annotation) => {
      const { Id } = annotation as PdfAnswered;
      return applyToAnnotation(Id, (annotation as PdfAnswered).IsComment());
    },
    takes: () => true,
    set: (comment, { from, to }, run) => {
      const annotation = comment as PdfAnswered;
      const { Id } = annotation;
      if (from && to && secondId(from, Id) !== secondId(to, Id))
        unrecorded(win, () => replaceFirst(annotation, from, to as PdfCommentData));
      run();
      if (!to) return;
      // Eine Antwort für ganz vorn hängt die Engine hinten an (pdf/src/annotations/base.js AddReplyByCommentData).
      // Am Textfeld ist die erste der Kommentar selbst; er steht nicht in der Liste und bleibt vorn.
      const places = new Map(repliesOf(to, DOCUMENT_FIELDS).map((reply, index) => [idOf(reply), index]));
      const placeOf = (answer: { Id: string }) => places.get(answer.Id) ?? -1;
      annotation.GetReplies().sort((a, b) => placeOf(a) - placeOf(b));
    },
  });
};
