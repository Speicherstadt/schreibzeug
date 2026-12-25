/** The font size at the cursor or of all that is selected, as the engine works it out (word-mobile-view.ts). */
import { drawingFontSize, type TextClasses } from "./drawing-font-size";
import type { LaidOutDocument } from "./word-mobile-view";

/** Whether text and a table are selected together. */
export const spansTable = ({ Controller }: LaidOutDocument): boolean => {
  const { Selection, Content } = Controller.GetCurrentTopDocContent() ?? {};
  if (!Selection?.Use || !Content) return false;
  const [from = 0, to = 0] = [Selection.StartPos, Selection.EndPos].sort((a, b) => a - b);
  return from < to && Content.slice(from, to + 1).some((element) => element.IsTable());
};

/**
 * For a drawing the document itself looks at the text around it (GraphicObjects.js documentUpdateInterfaceState).
 * For a selection with a table it leaves out the table's text as soon as something in it was changed
 * (word/Editor/Paragraph/Run/FontCalculator.js HandleRegularSelection).
 */
export const sizeAtCursor = (classes: TextClasses, document: LaidOutDocument): number | null => {
  if (document.IsDrawingSelected()) return drawingFontSize(classes, document.DrawingObjects);
  const at = spansTable(document) ? document.Controller : document;
  return at.GetCalculatedTextPr()?.FontSize ?? null;
};
