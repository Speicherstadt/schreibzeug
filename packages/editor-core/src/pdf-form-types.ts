import type { SendingHistory } from "./blocked-undo";
import type { LockCheck } from "./pdf-append";
import type { PdfPlaced } from "./pdf-place-types";
import type { SentHistory } from "./pdf-undo-append";

/**
 * Was Formularfelder, Verlauf und gemeinsames Bearbeiten im PDF-Editor brauchen, von Hand getippt wie
 * pdf-types.ts.
 */

/** Eine Änderung im Verlauf (common/HistoryCommon.js `CChangesBase`); `Redo` setzt sie noch einmal. */
export interface PdfChange {
  /** Was sie ändert, etwa ein Formularfeld (pdf/src/forms/base/base.js) oder eine Anmerkung (annotations/base.js). */
  Class?: {
    IsForm?(): boolean;
    IsFreeText?(): boolean;
    GetAllWidgets?(): Array<Partial<PdfCheckBox>>;
    /** Falsch bei Textfeld und beschrifteter Linie: Ihr Text steht auf der Seite. */
    IsUseContentAsComment?(): boolean;
    _contents?: unknown;
    /** Das PDF einer Anmerkung; `CheckComment` meldet ihren Kommentar (pdf/src/document.js). */
    GetDocument?(): { CheckComment(annotation: object): void };
  } | null;
  /** historyitem_… (common/HistoryCommon.js) */
  Type: number;
  Redo(): void;
  /** Setzt den alten oder neuen Wert beim Einspielen, Rückgängigmachen und Wiederholen. */
  private_SetValue(value: unknown): void;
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

/** Ein Stück Text mit einer Formatierung (word/Editor/Run.js). */
export interface TextRun {
  Content: { GetCodePoint?(): number }[];
  /** Hängt den Text an; null, wenn er abbricht. */
  Get_Text(into: { Text: string | null }): void;
}

/** Zählt Zeichen, wie man sie sieht (word/Editor/Paragraph/GraphemesCounter.js); `style` ist die Schrift dazu. */
export interface GraphemesCounter {
  GetCount(codes: number[], style: object): number;
  /** Der Anfang mit so vielen Zeichen. */
  Trim(codes: number[], count: number, style: object): number[];
}

/** Was Text- und Kombifeld gemeinsam haben (pdf/src/forms/text.js, combobox.js). */
export interface PdfTypedField {
  /** Die Prüfung der Eingabe; mit dem Text, den ein Skript des Felds daraus macht. */
  DoKeystrokeAction(codes?: number[] | null, ...rest: unknown[]): object;
  /** Wo im Text das Zeichen mit dieser Nummer steht, für Anfang und Ende einer Auswahl. */
  CalcDocPos(start: number, end: number): object;
  content: { getAllText(): string; GetCalculatedTextPr(): object };
}

/** Ein Textfeld (pdf/src/forms/text.js). */
export interface PdfTextField extends PdfTypedField {
  /** Was im Feld steht, auch noch nicht übernommen. */
  GetValue(): string;
  /** Der übernommene Wert, der in die Datei kommt (pdf/src/forms/base/base.js). */
  GetParentValue(): string | undefined;
  SetNeedCommit(isNeeded: boolean): void;
  Commit(): void;
  /** Zeigt diesen Text, etwa nach dem Übernehmen oder von anderen. */
  UpdateDisplayValue(text: string): void;
  /** Kürzt Getipptes oder Eingefügtes auf das Zeichenlimit; der Text steht dabei schon im Feld. */
  clipEnterChars(codes: number[]): number[];
  /** 0 ohne Limit. */
  GetCharLimit(): number;
  /** Ob der Text breiter oder höher ist als das Feld; danach ist sein Umbruch berechnet. */
  IsTextOutOfForm(content: PdfFieldContent): { hor: boolean; ver: boolean };
  GetType(): number;
}

/** Der Text eines Felds, ein einziger Absatz (pdf/src/forms/textBoxContent.js). */
export interface PdfFieldContent {
  /** Die Zahl der Zeilen; 0, solange der Umbruch nicht berechnet ist (word/Editor/Paragraph.js). */
  GetElement(at: 0): { GetLinesCount(): number };
}

/** Felder, deren Klassen Schreibzeug ändert; das Kombifeld hat eigene Kopien vieler Methoden des Textfelds. */
export interface PdfFieldClasses {
  CTextField: { prototype: PdfTextField };
  CComboBoxField: { prototype: PdfTypedField };
  /** Das Signaturfeld; ihm fehlt, womit die anderen Felder sich beim Speichern schreiben (pdf/src/forms/signature.js). */
  CSignatureField: { prototype: { WriteToBinary?(memory: object): void } };
}

/** Das Formularfeld, in das geklickt wurde oder in das man mit Tab kam. */
export interface PdfOpenForm extends PdfPlaced {
  /** Ob es gerade ausgefüllt wird (pdf/src/forms/base/base.js). */
  IsInForm(): boolean;
  /** Ob es auf einer Seite des Dokuments steht; nicht, wenn sie entfernt ist. */
  IsUseInDocument(): boolean;
  /** Die Felder mit demselben Elternfeld und es selbst, auch auf entfernten Seiten. */
  GetAllWidgets(): ReadonlyArray<{ GetFullName(): string }>;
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
  /**
   * Der Text, den die Engine zuletzt gesetzt hat; seit jemand getippt hat, gilt er nicht mehr, und
   * `_useDisplayValue` ist aus (pdf/src/forms/text.js GetValue, OnContentChange).
   */
  _displayValue?: string;
  _useDisplayValue?: boolean;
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

/** Was das Dokument von seinen Formularfeldern weiß (pdf/src/document.js `CPDFDoc`). */
export interface PdfFormDocument {
  /** Alle Formularfelder, durch die Tab führt. */
  widgets: readonly unknown[];
  /** Die Felder dieses Namens auf den Seiten des Dokuments, ohne Namen alle. */
  GetAllWidgets(name?: string): unknown[];
  /** Das Formularfeld, in das geklickt wurde, falls eins (pdf/src/document.js). */
  activeForm: PdfOpenForm | null;
  /** Übernimmt, was im Feld steht, als eigenen Schritt (pdf/src/document.js). */
  CommitField(field: PdfOpenForm): void;
}

/** Ein Verlauf der Engine (word/Editor/History.js, pdf/src/history/history.js). */
export interface PdfHistory extends SendingHistory {
  /** Hält eine Änderung fest; `Type` ist ihre Art (common/HistoryCommon.js historyitem_…). */
  Add(change: { Type: number }): void;
  Points: Array<{ Items: Array<{ Data: PdfChange }> }>;
  /** Der letzte Schritt, der noch gilt; -1 ohne einen. */
  Index: number;
  /** Bis zu diesem Schritt ist alles gesendet. */
  SavedIndex: number | null;
  Can_Undo(): boolean;
  Can_Redo(): boolean;
  Clear_Redo(): void;
  /** Dazwischen hält er nichts fest. */
  TurnOff(): void;
  TurnOn(): void;
  /** Wie oft er gerade abgeschaltet ist; er hält nur etwas fest, solange das 0 ist. */
  TurnOffHistory: number;
  Create_NewPoint(description: number): boolean;
  Is_LastPointEmpty(): boolean;
  Remove_LastPoint(): void;
}

/** pdf/src/CollaborativeEditing.js, common/CollaborativeEditingBase.js */
export interface PdfCollaborativeEditing extends LockCheck {
  CoHistory: SentHistory;
  /** Ob einer der schon gesendeten eigenen Schritte zurückzunehmen ist. */
  CanUndo(): boolean;
  /** Ob die Engine auf das Relay wartet; so lange nimmt sie nichts an. */
  Get_GlobalLock(): boolean;
  Is_SingleUser(): boolean;
  /** Ob etwas von anderen einzuspielen ist (common/CollaborativeEditingBase.js). */
  Have_OtherChanges(): boolean;
  /** Spielt ein, was andere geändert haben (pdf/src/CollaborativeEditing.js). */
  Apply_Changes(done?: () => void): void;
  /** Was andere geändert haben und hier noch nicht eingespielt ist, in der Reihenfolge des Relays. */
  m_aChanges: Array<{ Apply_Data(): void }>;
  /** Läuft, sobald auch die Bilder dazu geladen sind (pdf/src/CollaborativeEditing.js OnEnd_Load_Objects). */
  m_aEndLoadCallbacks: Array<() => void>;
  /** Gibt frei, was andere gesperrt hatten und mit ihren eingespielten Änderungen freigaben. */
  Release_Locks(): void;
  /** Spielt genau das ein (common/CollaborativeEditingBase.js), innerhalb von `Apply_Changes`. */
  Apply_OtherChanges(): void;
}
