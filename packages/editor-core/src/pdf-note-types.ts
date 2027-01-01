import type { EngineCommentData } from "./engine-types";

/** Eine Anmerkung, wie sie in der Datei steht (drawingfile.wasm `getAnnotationsInfo`; pdf-replies.ts). */
export interface PdfAnnotationInfo {
  /** `ANNOTATIONS_TYPES` */
  type: number;
  /** `i` ist die Nummer der Anmerkung in der Datei. */
  AP: { i: number };
  /** Der Rahmen auf der Seite, ab der Ecke oben links. */
  rect: { x1: number; y1: number; x2: number; y2: number };
  /** Die Punkte eines Vielecks oder Linienzugs, je x und y (pdf-shapes.ts). */
  Vertices?: number[];
  /** Der Effekt am Rand: `S` 1 ist wolkig, `I` seine Stärke (pdf-shapes.ts). */
  BE?: { S?: number; I?: number };
  /** Die Nummer der Anmerkung, auf die sie sich bezieht (`IRT`). */
  RefTo?: number | undefined;
  /** Der Text, an Markierung und Form der Kommentar. */
  Contents?: string | undefined;
  /** An einer Linie: Der Text steht als Beschriftung an ihr. */
  Cap?: boolean;
  /** `TEXT_ANNOT_STATE_MODEL` */
  StateModel?: number;
  /** Was die Engine beim Speichern zu ihren eigenen Anmerkungen ablegt (`OMetadata`), als JSON. */
  meta?: string | undefined;
}

/** Millisekunden seit 1970, auch als Text, oder ein Datum, wie es in der Datei steht („D:2026…“). */
export type PdfNoteTime = string | number | undefined;

/** pdf/src/annotations/text.js, base.js: die Datumsangaben einer Notiz oder Antwort. */
export interface PdfNote {
  SetCreationDate(time: PdfNoteTime): void;
  SetModDate(time: PdfNoteTime): void;
  /** Mit `true` so, wie es in die Datei kommt. */
  GetModDate(forFile?: boolean): string | undefined;
}

/** pdf/src/annotations/text.js: eine Notiz oder Antwort (pdf-notes.ts). */
export interface PdfAnswer extends PdfNote {
  /** Woran die Engine sie erkennt (pdf/src/annotations/base.js GetId). */
  Id: string;
  GetAscCommentData(): EngineCommentData | undefined;
  /** `TEXT_ANNOT_STATE`, undefined ohne Stand. */
  GetState(): number | undefined;
  SetState(state: number): void;
  /** Ihr Platz auf der Seite: x1, y1, x2, y2 (pdf/src/annotations/base.js). */
  SetRect(rect: number[]): void;
}

/** word/Editor/Comments.js `CCommentData`: ein Eintrag, wie die Engine ihn überträgt; `m_sUserData` ist die Kennung. */
export interface PdfCommentData {
  m_sUserData?: string;
  m_sOOTime?: string;
  m_sUserId?: string;
  m_sUserName?: string;
  SetUserData(id: string): void;
}

/** pdf/src/annotations: die Klassen mit eigenen Methoden für Kommentare; Markierungen erben von Base. */
export type PdfAnsweredKind =
  | "Base"
  | "FreeText"
  | "Line"
  | "Square"
  | "Circle"
  | "Ink"
  | "Polygon"
  | "PolyLine"
  | "Stamp";

/** pdf/src/annotations/base.js: eine Anmerkung mit ihren Antworten (pdf-notes.ts, pdf-replies.ts). */
export interface PdfAnswered extends Pick<PdfNote, "SetModDate" | "GetModDate"> {
  Id: string;
  GetContents(): string | null | undefined;
  SetContents(text: string | undefined): void;
  GetAuthor(): string | undefined;
  SetAuthor(name: string | undefined): void;
  SetUserId(id: string | undefined): void;
  GetReplies(): PdfAnswer[];
  /** Ob ihr Text der Kommentar ist; bei Textfeld und beschrifteter Linie ist es die erste Antwort, ihr Text steht auf der Seite. */
  IsUseContentAsComment(): boolean;
  /** Ob sie eine Notiz ist (pdf/src/annotations/text.js). */
  IsComment(): boolean;
  /** Legt aus den Kommentardaten eine Antwort an, an dieser Stelle unter den Antworten im Kommentar. */
  AddReplyByCommentData(data: PdfCommentData, index?: number): void;
  /** Setzt den ganzen Kommentar ein und hält das im Verlauf fest; ohne Daten entfernt es ihn. */
  EditCommentData(data: PdfCommentData | undefined): void;
  /** Ihr Kommentar mit allen Antworten, undefined ohne einen. */
  GetAscCommentData(): EngineCommentData | undefined;
}

/** Womit die Engine Anmerkungen aus der Datei anlegt und zeichnet (pdf-shapes.ts, pdf-unreadable.ts). */
export interface PdfReadingClasses {
  /** pdf/src/annotations/stamp.js: die Zeichnung eines Stempels; ob stattdessen sein Aussehen aus der Datei gilt. */
  CAnnotationStamp: {
    prototype: { SetRenderStructure(drawing?: unknown): void; SetDrawFromStream(fromFile: boolean): void };
  };
  /** pdf/src/document.js: legt eine Anmerkung aus der Datei an. */
  ReadAnnotFromJSON(info: PdfAnnotationInfo, doc: unknown): unknown;
  /** pdf/src/annotations/circle.js: der wolkige Rand (`BE`) durch diese Punkte; ohne Punkte eine Ellipse. */
  generateCloudyGeometry(points: Array<{ x: number; y: number }> | undefined, ...rest: unknown[]): unknown;
  /** pdf/src/document.js: hängt eine Antwort aus der Datei an ihre Anmerkung. */
  ReadAnnotReplyJSON(
    answered: PdfAnswered,
    reply: {
      Contents?: string;
      State?: number;
      StateModel?: number;
      rect?: Record<"x1" | "y1" | "x2" | "y2", number>;
    },
  ): void;
}

/** common/HistoryCommon.js: die Art der Änderung, mit der eine Notiz ihren Stand für sich überträgt (pdf-notes.ts). */
export type NoteChangeTypes = {
  historyitem_Pdf_Text_Annot_State: number;
  /** Der Text einer Anmerkung (pdf-text-box.ts). */
  historyitem_Pdf_Annot_Contents: number;
};
