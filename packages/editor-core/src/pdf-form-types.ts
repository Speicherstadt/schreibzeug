/** Was Formularfelder im PDF-Editor brauchen, von Hand getippt wie pdf-types.ts. */

/** Das Formularfeld, in das geklickt wurde. */
export interface PdfOpenForm {
  /** Ob es gerade ausgefüllt wird (pdf/src/forms/base/base.js). */
  IsInForm(): boolean;
  /** Ob es auf einer Seite des Dokuments steht; nicht, wenn sie entfernt ist. */
  IsUseInDocument(): boolean;
  GetType(): number;
  /** Nur bei Textfeldern (pdf/src/forms/text.js). */
  IsPassword?(): boolean;
  /** Was im Feld steht, auch noch nicht übernommen; bei einer Option ihr Exportwert. */
  GetValue(): string | undefined;
  /** Der Wert, der gilt und in die Datei kommt (pdf/src/forms/base/base.js). */
  GetParentValue(): string | undefined;
  /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
  IsNeedCommit(): boolean;
  SetNeedCommit(isNeeded: boolean): void;
  /** Ob eine Eingabemethode hier ein Wort beginnen kann; nur in Text- und Kombifeldern zum Tippen. */
  canBeginCompositeInput(): boolean;
  /** Ersetzt den Text, wenn sich der Wert ändert; nur Text- und Kombifeld. */
  UpdateDisplayValue?(text: string): void;
  /** Setzt eine gewählte Option, auch beim Einspielen; nur Kombi- und Listenfeld. */
  SelectOption?(index: number): void;
  /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
  UndoNotAppliedChanges(): void;
  /** Sein Text (word/Editor/DocumentContent.js, pdf/src/forms/textBoxContent.js). */
  GetDocContent(): {
    IsSelectedAll(): boolean;
    SelectAll(): void;
    /** Der Cursor ans Ende; ohne `select` ist danach nichts markiert. */
    MoveCursorToEndPos(select: boolean): void;
  };
}
