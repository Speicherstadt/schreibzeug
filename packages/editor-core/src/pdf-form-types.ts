/**
 * Was Formularfelder, Verlauf und gemeinsames Bearbeiten im PDF-Editor brauchen, von Hand getippt wie
 * pdf-types.ts.
 */

/** Eine Änderung im Verlauf (common/HistoryCommon.js `CChangesBase`); `Redo` setzt sie noch einmal. */
export interface PdfChange {
  /** Was sie ändert, etwa ein Formularfeld (pdf/src/forms/base/base.js). */
  Class?: { IsForm?(): boolean; IsFreeText?(): boolean } | null;
  Redo(): void;
}

/** Ein Kästchen oder eine Option einer Auswahl. */
export interface PdfCheckBox {
  IsChecked(): boolean;
  GetExportValue(): string;
  SetChecked(isChecked: boolean): void;
  /** Setzt es, wenn die Engine eine Änderung einspielt, zurücknimmt oder wiederholt. */
  private_SetValue(value: unknown): void;
  /** Gleicht die anderen derselben Auswahl an dieses an, wie nach einem Klick darauf. */
  Commit2(): void;
}

/** Das Formularfeld, in das geklickt wurde. */
export interface PdfOpenForm {
  IsInForm(): boolean;
  GetType(): number;
  IsPassword?(): boolean;
  /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
  IsNeedCommit(): boolean;
  SetNeedCommit(isNeeded: boolean): void;
  /** Ersetzt den Text im Feld, wenn sich sein Wert ändert; nur Text- und Kombifeld. */
  UpdateDisplayValue?(text: string): void;
  /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
  UndoNotAppliedChanges(): void;
  /** Sein Text; der Cursor ans Ende, ohne etwas zu markieren (pdf/src/forms/textBoxContent.js). */
  GetDocContent(): { MoveCursorToEndPos(select: boolean): void };
}

/**
 * Eine angeklickte Anmerkung. `IsInTextBox` heißt nur beim Textfeld (`IsFreeText`), dass es zum Tippen offen
 * ist (pdf/src/annotations/freeText.js); Formen erben eine andere Fassung (pdf/src/drawings/drawingPrototype.js),
 * Notizen keine.
 */
export interface PdfOpenAnnotation {
  IsTextMarkup(): boolean;
  IsFreeText(): boolean;
  IsInTextBox?(): boolean;
  GetContents(): string | undefined;
  /** Die Sperre der Anmerkung (common/editorscommon.js `CLock`); `Check` merkt sie zur Prüfung vor. */
  Lock: { Check(): void };
  /** Der Text eines Textfelds; Notizen und Markierungen haben keinen. */
  GetDocContent: PdfOpenForm["GetDocContent"];
  /** Ersetzt den ganzen Text eines Textfelds durch seinen Wert. */
  private_UpdateRichContent?(): void;
}

/** Ein Verlauf der Engine (word/Editor/History.js, pdf/src/history/history.js). */
export interface PdfHistory {
  /** Was im Dokument steht, sind die Schritte bis `Index`; bis `SavedIndex` sind sie gesendet. */
  Points: Array<{ Items: Array<{ Data: PdfChange }> }>;
  Index: number;
  SavedIndex: number | null;
  Can_Undo(): boolean;
  Can_Redo(): boolean;
  Clear_Redo(): void;
  /** Dazwischen hält er nichts fest. */
  TurnOff(): void;
  TurnOn(): void;
  /** Wie oft er gerade abgeschaltet ist; er hält nur etwas fest, solange das 0 ist. */
  TurnOffHistory: number;
}

/** pdf/src/CollaborativeEditing.js, common/CollaborativeEditingBase.js */
export interface PdfCollaborativeEditing {
  /** Ob einer der schon gesendeten eigenen Schritte zurückzunehmen ist. */
  CanUndo(): boolean;
  /** Ob die Engine auf das Relay wartet; so lange nimmt sie nichts an. */
  Get_GlobalLock(): boolean;
  Is_SingleUser(): boolean;
  /** Spielt ein, was andere geändert haben (pdf/src/CollaborativeEditing.js). */
  Apply_Changes(done?: () => void): void;
  /** Was andere geändert haben und hier noch nicht eingespielt ist, in der Reihenfolge des Relays. */
  m_aChanges: Array<{ Apply_Data(): void }>;
  /** Spielt genau das ein (common/CollaborativeEditingBase.js), innerhalb von `Apply_Changes`. */
  Apply_OtherChanges(): void;
}
