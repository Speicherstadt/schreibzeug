import type { PdfPlaced } from "./pdf-place-types";

/** Was Formularfelder im PDF-Editor brauchen, von Hand getippt wie pdf-types.ts. */

/** Das Formularfeld, in das geklickt wurde oder in das man mit Tab kam. */
export interface PdfOpenForm extends PdfPlaced {
  /** Ob es gerade ausgefüllt wird (pdf/src/forms/base/base.js). */
  IsInForm(): boolean;
  /** Ob es auf einer Seite des Dokuments steht; nicht, wenn sie entfernt ist. */
  IsUseInDocument(): boolean;
  GetType(): number;
  /** Nur bei Textfeldern (pdf/src/forms/text.js). */
  IsPassword?(): boolean;
  /** Ob man gerade hineintippen kann: ein Textfeld oder ein Auswahlfeld zum Tippen, nicht gesperrt (pdf/src/forms/). */
  IsCanEditText(): boolean;
  /** Was im Feld steht, auch noch nicht übernommen; bei einer Option ihr Exportwert. */
  GetValue(): string | undefined;
  /** Der Wert, der gilt und in die Datei kommt (pdf/src/forms/base/base.js). */
  GetParentValue(): string | undefined;
  /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
  IsNeedCommit(): boolean;
  SetNeedCommit(isNeeded: boolean): void;
  /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
  UndoNotAppliedChanges(): void;
  /** Ob eine Eingabemethode hier ein Wort beginnen kann; nur in Text- und Kombifeldern zum Tippen. */
  canBeginCompositeInput(): boolean;
  /** `false`, wenn das Feld den Text nicht annimmt; dann steht darin wieder, was vorher da war. */
  EnterText(codes: number[]): boolean;
  /** Ersetzt den Text, wenn sich der Wert ändert; nur Text- und Kombifeld. */
  UpdateDisplayValue?(text: string): void;
  /** Setzt eine gewählte Option, auch beim Einspielen; nur Kombi- und Listenfeld. */
  SelectOption?(index: number): void;
  /** Nur Textfelder haben das (pdf/src/forms/text.js). */
  IsDoNotScroll?(): boolean;
  content: { GetSelectionState(): object; SetSelectionState(state: object): void };
  /**
   * Der Text im Feld mit seiner Schreibmarke; mit einer Markierung steht sie nirgends
   * (word/Editor/DocumentContent.js, pdf/src/forms/textBoxContent.js).
   */
  GetDocContent(): {
    IsCursorAtBegin(): boolean;
    IsCursorAtEnd(): boolean;
    IsSelectionEmpty(): boolean;
    IsSelectedAll(): boolean;
    SelectAll(): void;
    RemoveSelection(): void;
    /** Der Cursor ans Ende; ohne `select` ist danach nichts markiert. */
    MoveCursorToEndPos(select: boolean): void;
    getAllText(): string;
  };
}
