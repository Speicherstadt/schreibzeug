import type { PdfPlaced } from "./pdf-place-types";

/** Was Formularfelder im PDF-Editor brauchen, von Hand getippt wie pdf-types.ts. */

/** Das Formularfeld, in das geklickt wurde oder in das man mit Tab kam. */
export interface PdfOpenForm extends PdfPlaced {
  IsInForm(): boolean;
  GetType(): number;
  IsPassword?(): boolean;
  /** Ob man gerade hineintippen kann: ein Textfeld oder ein Auswahlfeld zum Tippen, nicht gesperrt (pdf/src/forms/). */
  IsCanEditText(): boolean;
  /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
  IsNeedCommit(): boolean;
  /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
  UndoNotAppliedChanges(): void;
  SetNeedCommit(isNeeded: boolean): void;
  /** Nur in Textfeldern und Auswahlfeldern zum Tippen. */
  canBeginCompositeInput(): boolean;
  /** `false`, wenn das Feld den Text nicht annimmt; dann steht darin wieder, was vorher da war. */
  EnterText(codes: number[]): boolean;
  /** Nur Textfelder haben das (pdf/src/forms/text.js). */
  IsDoNotScroll?(): boolean;
  content: { GetSelectionState(): object; SetSelectionState(state: object): void };
  /** Der Text im Feld mit seiner Schreibmarke; mit einer Markierung steht sie nirgends (word/Editor/DocumentContent.js). */
  GetDocContent(): {
    IsCursorAtBegin(): boolean;
    IsCursorAtEnd(): boolean;
    IsSelectionEmpty(): boolean;
    RemoveSelection(): void;
    getAllText(): string;
  };
}
