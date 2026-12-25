/**
 * Tippen, während ein Bild ausgewählt ist, wie nach „Bild einfügen“. Die Engine setzt den Cursor dann
 * vor das Bild und verwirft das Zeichen; nur Enter holt sie nach (sdkjs common/Drawings/
 * CommonController.js applyTextFunction). Hier verlässt der Cursor das Bild vorher, nach hinten:
 * Dort ginge das Tippen auch ohne die Auswahl weiter.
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
  RemoveSelection(): void;
  /** Getippter Text, als Zeichenkette oder Codepoints. */
  EnterText(value: string | number | number[] | null | undefined): boolean;
  AddToParagraph(item: ParagraphItem, recalculate?: boolean): void;
  AddNewParagraph(recalculate?: boolean, force?: boolean): void;
};

const leavePicture = (document: PictureDocument): void => {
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

export const typeBehindPictures = (document: PictureDocument): void => {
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
};
