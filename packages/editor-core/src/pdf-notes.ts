import type { EngineCommentData } from "./engine-types";
import type { PdfAnswer, PdfAnsweredKind } from "./pdf-note-types";
import { keepTextOfTextBoxes } from "./pdf-text-box";
import type { PdfWindow } from "./pdf-types";

/**
 * Lässt die Engine eine offene Notiz auch als offen melden. Sie antwortet dafür mit undefined statt
 * false (pdf/src/annotations/text.js GetAscCommentData), und beim Übertragen wird alles außer false zu
 * „wahr“ (common/Drawings/Metafile.js WriteBool). Mit jeder Antwort, die den ganzen Kommentar
 * zurückgibt, und mit jedem „Rückgängig“, für das sie sich den alten Stand selbst so merkt
 * (pdf/src/annotations/base.js EditCommentData), stand die Notiz bei den anderen als erledigt da (#345).
 */
export const reportOpenNotes = (win: PdfWindow): void => {
  const note = win.AscPDF.CAnnotationText.prototype;
  const read = note.GetAscCommentData;
  note.GetAscCommentData = function () {
    const data = read.call(this);
    data?.asc_putSolved(data.asc_getSolved() === true);
    return data;
  };
};

/** Die Anmerkungen, an denen ein Kommentar hängen kann, außer der Notiz selbst; Base für Markierungen. */
const ANSWERED: PdfAnsweredKind[] = [
  "Base",
  "FreeText",
  "Line",
  "Square",
  "Circle",
  "Ink",
  "Polygon",
  "PolyLine",
  "Stamp",
];

/**
 * Meldet auch einen Kommentar an Textfeld, Markierung oder Form als erledigt. Die Engine schreibt den
 * Stand dann in jede Antwort, liest ihn beim Öffnen aber nicht und meldet immer „offen“
 * (pdf/src/annotations/base.js EditCommentData und GetAscCommentData, freeText.js, line.js;
 * pdf/src/document.js ReadAnnotReplyJSON): Nach dem nächsten Öffnen war er wieder offen (#405).
 */
export const reportResolvedAnswers = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    readReply(answered, reply);
    if (reply.State != null) answered.GetReplies().at(-1)?.SetState(reply.State);
  };

  const { Accepted, Completed } = AscPDF.TEXT_ANNOT_STATE;
  const isResolved = (answer: PdfAnswer | undefined) =>
    answer !== undefined && [Accepted, Completed].includes(answer.GetState() ?? -1);
  // Formen und Textfelder haben eine Kopie der Methoden, keine geerbten (Object.assign in square.js usw.).
  for (const kind of ANSWERED) {
    const { prototype } = AscPDF[`CAnnotation${kind}`];
    const read = prototype.GetAscCommentData;
    prototype.GetAscCommentData = function () {
      const data = read.call(this);
      data?.asc_putSolved(isResolved(this.GetReplies()[0]));
      return data;
    };
  }
};

/**
 * Lässt einer Antwort aus der Datei ihren Platz. Die Engine liest ihn nicht ein (pdf/src/document.js
 * ReadAnnotReplyJSON legt sie mit leerem Rechteck an). Seit sie vorhandene Antworten ändert statt neu
 * anlegt, schriebe sie dieses leere Rechteck in die Datei: Die Antwort stünde ohne Ausdehnung in der Ecke
 * der Seite (#405).
 */
export const keepAnswerPlaces = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    readReply(answered, reply);
    const { rect } = reply;
    if (rect) answered.GetReplies().at(-1)?.SetRect([rect.x1, rect.y1, rect.x2, rect.y2]);
  };
};

/**
 * Schreibt auch „wieder offen“ in die Datei. Die Engine setzt dafür „Unknown“, und das lässt x2t beim
 * Speichern weg: In der Datei blieb „Accepted“ stehen, und nach dem nächsten Öffnen war die Notiz wieder
 * erledigt (#405). „None“ steht für dasselbe und kommt an (ISO 32000-1, Tabelle 171). Die Engine setzt
 * „Unknown“ aber bei jeder Änderung an einer offenen Notiz: Eine, die nie erledigt war, bleibt deshalb ohne
 * Stand, und einer aus einem anderen Programm, etwa „Rejected“, bleibt in der Datei stehen.
 */
export const saveReopenedNotes = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const note = AscPDF.CAnnotationText.prototype;
  const { Accepted, Completed, None, Unknown } = AscPDF.TEXT_ANNOT_STATE;
  const wasResolved = [Accepted, Completed, None];
  const setState = note.SetState;
  note.SetState = function (state) {
    const isReopened = state === Unknown && wasResolved.includes(this.GetState() ?? Unknown);
    setState.call(this, isReopened ? None : state);
  };
};

/**
 * Reiht eine neue Antwort hinter die vorhandenen, auch an Textfeld und beschrifteter Linie. Dort ist der
 * Kommentar selbst die erste Antwort, die Engine zählt ihn beim Einfügen aber nicht mit
 * (pdf/src/annotations/base.js EditCommentData, AddReplyByCommentData): Die neue Antwort stand vor der
 * letzten (#405).
 */
export const addAnswersLast = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  for (const { prototype } of [AscPDF.CAnnotationFreeText, AscPDF.CAnnotationLine]) {
    const add = prototype.AddReplyByCommentData;
    prototype.AddReplyByCommentData = function (data, index) {
      const isCounted = index === undefined || this.IsUseContentAsComment();
      add.call(this, data, isCounted ? index : index + 1);
    };
  }
};

/**
 * Lässt einer neuen Antwort die Kennung, mit der sie geschickt wurde. Die Engine gibt ihr sonst eine eigene
 * aus einem Zähler, der bei jeder Person anders steht (common/editorscommon.js CIdCounter.Get_NewId,
 * „off_…“). An der Kennung erkennt sie aber, was schon da ist (pdf/src/annotations/base.js EditCommentData):
 * Hieß bei einer Person schon etwas anderes so, legte sie die Antwort nicht an, und in der Datei, die diese
 * Person speicherte, fehlte sie (#405).
 */
export const shareAnswerIds = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  for (const kind of ANSWERED) {
    const { prototype } = AscPDF[`CAnnotation${kind}`];
    const add = prototype.AddReplyByCommentData;
    prototype.AddReplyByCommentData = function (data, index) {
      const id = data.m_sUserData;
      const before = new Set(this.GetReplies());
      add.call(this, data, index);
      const added = this.GetReplies().find((answer) => !before.has(answer));
      if (!id || !added) return;
      added.Id = id;
      data.SetUserData(id);
    };
  }
};

/**
 * Überträgt den Stand nur mit dem Kommentar. Die Engine schickt ihn mit jeder Antwort noch einmal für sich
 * (pdf/src/annotations/base.js EditCommentData, text.js SetState), an einer Notiz ohne Stand schon mit der
 * ersten: Hatte sie inzwischen jemand erledigt, war sie dort wieder offen und bei den anderen erledigt (#511).
 * Beim Einspielen setzt jede Person den Stand ohnehin aus dem Kommentar.
 */
export const shareStateWithComment = (win: Pick<PdfWindow, "AscCommon" | "AscDFH" | "AscPDF">): void => {
  const answered = win.AscPDF.CAnnotationBase.prototype;
  const edit = answered.EditCommentData;
  answered.EditCommentData = function (data) {
    const { History } = win.AscCommon;
    const add = History.Add;
    History.Add = function (change) {
      if (change.Type !== win.AscDFH.historyitem_Pdf_Text_Annot_State) add.call(this, change);
    };
    try {
      edit.call(this, data);
    } finally {
      History.Add = add;
    }
  };
};

/** Führt etwas aus, ohne dass der Verlauf es festhält. */
export const unrecorded = ({ AscCommon }: Pick<PdfWindow, "AscCommon">, run: () => void): void => {
  const { History } = AscCommon;
  History.TurnOff();
  try {
    run();
  } finally {
    History.TurnOn();
  }
};

/**
 * Entfernt mit dem Kommentar auch den Text der Form. Die Engine überträgt das als zweite Änderung
 * (pdf/src/annotations/base.js RemoveComment); bei den anderen träfe sie den Kommentar, der inzwischen dort steht.
 */
export const removeTextWithComment = (win: Pick<PdfWindow, "AscCommon" | "AscPDF">): void => {
  for (const kind of ANSWERED) {
    const { prototype } = win.AscPDF[`CAnnotation${kind}`];
    const edit = prototype.EditCommentData;
    prototype.EditCommentData = function (data) {
      edit.call(this, data);
      if (!this.IsUseContentAsComment()) return;
      unrecorded(win, () => {
        if (!data) this.SetContents(undefined);
        // Ein Kommentar aus der Datei kann ohne Datum sein; nach „Rückgängig“ stünde dort sonst ein ungültiges.
        else if (Number(this.GetModDate()) === 0) this.SetModDate(undefined);
      });
    };
  }
};

/**
 * Meldet den Kommentar zu einer Notiz, deren Text leer war, auch bei den anderen und beim Wiederholen. Die Engine
 * setzt dort zuerst Person und Zeit und meldet ihn damit noch leer; den Text danach meldet sie nur, wenn vorher
 * keiner da war, nicht bei einem leeren (pdf/src/history/annotsChanges.js CChangesPDFAnnotContents). Jede Antwort
 * schickt den ganzen Kommentar zurück und löschte so den Text, auch in der Datei (#542). Beim Schreiben selbst
 * sorgt pdf-comments.ts dafür, Markierungen und Formen gelten mit leerem Text als unkommentiert
 * (pdf-removed-comments.ts).
 */
export const reportFilledNotes = ({ AscDFH }: Pick<PdfWindow, "AscDFH">): void => {
  const change = AscDFH.changesFactory[AscDFH.historyitem_Pdf_Annot_Contents]?.prototype;
  if (!change) return;
  const setValue = change.private_SetValue;
  change.private_SetValue = function (value) {
    const note = this.Class;
    const wasEmpty = note?._contents === "" && note.IsUseContentAsComment?.();
    setValue.call(this, value);
    if (wasEmpty && value) note.GetDocument?.().CheckComment(note);
  };
};

/** Alles, was die Engine an Notizen, Antworten und Textfeldern anders macht, bevor sie die Datei einliest. */
export const prepareNotes = (win: PdfWindow): void => {
  reportOpenNotes(win);
  reportResolvedAnswers(win);
  keepAnswerPlaces(win);
  saveReopenedNotes(win);
  addAnswersLast(win);
  shareAnswerIds(win);
  shareStateWithComment(win);
  removeTextWithComment(win);
  keepTextOfTextBoxes(win);
  reportFilledNotes(win);
};

/** Ein neuer Eintrag eines Kommentars, mit einer Kennung, die für alle gilt (shareAnswerIds). */
export const newNoteEntry = (win: PdfWindow): EngineCommentData => {
  const data = new win.Asc.asc_CCommentDataWord(null);
  data.asc_putUserData(win.AscCommon.CreateGUID());
  return data;
};
