/**
 * Tippen, während ein Bild ausgewählt ist, wie nach „Bild einfügen“. Die Engine setzt den Cursor dann
 * vor das Bild und verwirft das Zeichen; nur Enter holt sie nach (sdkjs common/Drawings/
 * CommonController.js applyDocContentFunction). Hier verlässt der Cursor das Bild vorher, nach hinten:
 * Dort ginge das Tippen auch ohne die Auswahl weiter.
 */

/** Was die Engine auswählt: `isImage` haben alle Formen, `parent` ist im Text ihr `ParaDrawing`. */
type SelectedDrawing = {
  isImage(): boolean;
  parent?: { GoToText?(before: boolean): void };
};

/** word/Editor/Document.js `CDocument`, soweit das Tippen neben Bildern es braucht. */
export type PictureDocument = {
  DrawingObjects: {
    selectedObjects: SelectedDrawing[];
    selection: { cropSelection?: unknown };
  };
  RemoveSelection(): void;
  EnterText(value: unknown): boolean;
  AddNewParagraph(recalculate?: boolean, force?: boolean): void;
};

const leavePicture = (document: PictureDocument): void => {
  const { selectedObjects, selection } = document.DrawingObjects;
  const [drawing] = selectedObjects;
  if (!drawing || selectedObjects.length > 1 || selection.cropSelection) return;
  if (!drawing.isImage() || !drawing.parent?.GoToText) return;
  document.RemoveSelection();
  drawing.parent.GoToText(false);
};

export const typeBehindPictures = (document: PictureDocument): void => {
  const enterText = document.EnterText.bind(document);
  const addNewParagraph = document.AddNewParagraph.bind(document);
  document.EnterText = (value) => {
    leavePicture(document);
    return enterText(value);
  };
  document.AddNewParagraph = (...args) => {
    leavePicture(document);
    addNewParagraph(...args);
  };
};
