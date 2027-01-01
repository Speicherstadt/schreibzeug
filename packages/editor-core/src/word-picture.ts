/**
 * Tippen, während ein Bild ausgewählt ist, wie nach „Bild einfügen“. Die Engine setzt den Cursor dann
 * vor das Bild und verwirft das Zeichen; nur Enter holt sie nach (sdkjs common/Drawings/
 * CommonController.js applyTextFunction). Hier verlässt der Cursor das Bild vorher, nach hinten:
 * Dort ginge das Tippen auch ohne die Auswahl weiter. Ebenso Text aus einer Eingabemethode oder der
 * Zwischenablage, den die Engine sonst vor das Bild setzt.
 */

/** Was die Engine auswählt: `isImage` haben alle Formen, `parent` ist im Text ihr `ParaDrawing`. */
type SelectedDrawing = {
  isImage(): boolean;
  parent?: {
    GoToText?(before: boolean): void;
    /** common/editorscommon.js `CLock`: ob jemand anderes den Absatz gesperrt hat. */
    GetParagraph?(): { Lock: { Is_Locked(): boolean } } | null | undefined;
  };
};

/** Was in den Absatz kommt; eine Formatierung (`ParaTextPr`) hat keine der drei Fragen. */
type ParagraphItem = { IsText?(): boolean; IsSpace?(): boolean; IsBreak?(): boolean };

/** word/Editor/Document.js `CDocument`, soweit das Tippen neben Bildern es braucht. */
export type PictureDocument = {
  DrawingObjects: { selectedObjects: SelectedDrawing[] };
  /** Ob man nur ansehen darf. `CanEdit` ist auch in geschützten Dokumenten falsch, die Bereiche freigeben. */
  IsViewMode(): boolean;
  /** Ob Bilder ausgewählt sind; `selectedObjects` allein sagt es nicht. */
  IsDrawingSelected(): boolean;
  RemoveSelection(): void;
  /** Getippter Text, als Zeichenkette oder Codepoints. */
  EnterText(value: string | number | number[] | null | undefined): boolean;
  AddToParagraph(item: ParagraphItem, recalculate?: boolean): void;
  AddNewParagraph(recalculate?: boolean, force?: boolean): void;
  /** word/Editor/document-composite-input.js: Eingabemethoden, Tottasten, manche Bildschirmtastaturen. */
  getCompositeInput(): { begin(): unknown };
  /** Auch die in Kopf- und Fußzeilen und Fußnoten, nicht die in Endnoten (DocumentContentBase.js). */
  GetAllDrawingObjects(): unknown[];
  Endnotes: { GetAllDrawingObjects(): unknown[] };
  /** Nimmt vor dem Einfügen weg, was ausgewählt ist. */
  RemoveBeforePaste(): void;
  /** Wählt nach dem Einfügen die Bilder darin aus. */
  SelectDrawings(drawings: unknown[], ...rest: unknown[]): void;
};

/** word/api.js: fügt ein, was aus der Zwischenablage kommt. */
export type PastingApi = { asc_PasteData(...args: unknown[]): void };

const leavePicture = (document: PictureDocument): void => {
  // Dann schreibt die Engine nichts, und das Bild bleibt ausgewählt.
  if (document.IsViewMode()) return;
  // Nach dem Ablegen von gezogenem Text ist der Cursor schon dort, die Liste der Bilder aber noch die alte
  // (word/Drawing/DrawingDocument.js EndTrackText).
  if (!document.IsDrawingSelected()) return;
  const { selectedObjects } = document.DrawingObjects;
  const [drawing] = selectedObjects;
  if (!drawing || selectedObjects.length > 1) return;
  if (!drawing.isImage() || !drawing.parent?.GoToText) return;
  document.RemoveSelection();
  drawing.parent.GoToText(false);
};

/** Ob jemand anderes den Absatz des ausgewählten Bildes gesperrt hat. */
const isParagraphLocked = ({ DrawingObjects: { selectedObjects } }: PictureDocument): boolean =>
  selectedObjects[0]?.parent?.GetParagraph?.()?.Lock.Is_Locked() ?? false;

const countDrawings = (document: PictureDocument): number =>
  document.GetAllDrawingObjects().length + document.Endnotes.GetAllDrawingObjects().length;

/**
 * Ein einzelner eingefügter Absatz verschmilzt mit dem, in dem der Cursor steht. Die Engine hält dessen Bilder dann
 * für eingefügt und wählt sie aus (common/wordcopypaste.js _selectShapesBeforeInsert); was man danach tippt, käme
 * vor das Eingefügte. Sie kopiert den Absatz dabei, deshalb zeigt nur die Zahl, ob alle davon neu sind.
 */
const selectOnlyPasted = (document: PictureDocument): void => {
  const pasting = { drawingsBefore: 0 };
  const removeBeforePaste = document.RemoveBeforePaste.bind(document);
  document.RemoveBeforePaste = () => {
    removeBeforePaste();
    pasting.drawingsBefore = countDrawings(document);
  };
  const selectDrawings = document.SelectDrawings.bind(document);
  document.SelectDrawings = (drawings, ...rest) => {
    const added = countDrawings(document) - pasting.drawingsBefore;
    if (added === drawings.length) selectDrawings(drawings, ...rest);
  };
};

export const typeBehindPictures = (document: PictureDocument, api: PastingApi): void => {
  const enterText = document.EnterText.bind(document);
  const addToParagraph = document.AddToParagraph.bind(document);
  const addNewParagraph = document.AddNewParagraph.bind(document);
  document.EnterText = (value) => {
    // Leer kommt es, wenn eine Bildschirmtastatur nur löscht (common/text_input2.js onInput).
    if (!Array.isArray(value) || value.length > 0) leavePicture(document);
    return enterText(value);
  };
  // Umbrüche und Sonderzeichen per Tastenkürzel gehen an `EnterText` vorbei. Die Sperre hat die Engine da
  // schon geprüft, aber nur die des Bildes (GraphicObjects.js documentIsSelectionLocked). Noch einmal mit
  // `IsSelectionLocked` geht nicht: Solange die Antwort des Relays aussteht, ist dort alles gesperrt.
  document.AddToParagraph = (item, ...rest) => {
    const isWritten = item?.IsText?.() || item?.IsSpace?.() || item?.IsBreak?.();
    if (isWritten && !isParagraphLocked(document)) leavePicture(document);
    addToParagraph(item, ...rest);
  };
  document.AddNewParagraph = (...args) => {
    leavePicture(document);
    addNewParagraph(...args);
  };
  // Beide prüfen danach selbst, ob jemand anderes den Absatz gesperrt hat, und lehnen dann ab. Bliebe das Bild
  // ausgewählt, prüften sie nur dessen Sperre und schrieben in den gesperrten Absatz.
  const compositeInput = document.getCompositeInput();
  const begin = compositeInput.begin.bind(compositeInput);
  compositeInput.begin = () => {
    leavePicture(document);
    return begin();
  };
  const pasteData = api.asc_PasteData.bind(api);
  api.asc_PasteData = (...args) => {
    leavePicture(document);
    pasteData(...args);
  };
  selectOnlyPasted(document);
};
