/*
 * Steht neben dem Cursor kein Text, etwa im leeren Absatz oder nach einem Leerzeichen am Ende, oder ist
 * ein Bild ausgewählt, hält die Engine die Stelle für nicht kommentierbar (word/Editor/Paragraph.js und
 * DrawingsController.js CanAddComment). Dann legt sie den Kommentar zum ganzen Dokument an
 * (word/Editor/Document.js AddComment), und andere Programme zeigen ihn nicht. Setzen kann sie die Stelle
 * trotzdem (Paragraph.js AddComment).
 */

type CanAddComment = { CanAddComment(): boolean };
/** word/Editor/Document.js `CDocument`, so weit es diese Datei braucht. */
export type CommentDocument = CanAddComment & {
  GetDocPosType(): number;
  GetCurrentParagraph(): CanAddComment | null;
  GetSelectedElementsInfo(): { GetInlineLevelSdt(): object | null; GetBlockLevelSdt(): object | null };
  DrawingObjects: { getMajorParaDrawing(): CommentDrawing | null };
};
/** word/Editor/Paragraph/ParaDrawing.js `ParaDrawing`, so weit es diese Datei braucht. */
type CommentDrawing = {
  GetId(): string;
  /** Wählt die Zeichnung wie ein Zeichen im Text aus; nur so lässt die Engine einen Kommentar zu. */
  SelectAsText(): void;
  /** Wählt sie als Objekt aus, mit Griffen. */
  SelectAsDrawing(): void;
  GetParagraph(): CommentParagraph | null;
};
/** word/Editor/Paragraph.js `Paragraph`, so weit es diese Datei braucht. */
type CommentParagraph = {
  /** Läufe, Links, Marken … */
  Content: readonly unknown[];
  AddComment(comment: EngineComment): void;
  GetParentShape(): { GetParaDrawing(): CommentDrawing | null } | null;
  /** Wo im Absatz die Zeichnung steht; Ebene 0 ist die Stelle in `Content`. */
  Get_DrawingObjectContentPos(id: string): { Get(depth: number): number } | null;
  Internal_Content_Add(position: number, item: CommentMark): void;
  Correct_Content(): void;
};
type CommentMark = { GetId(): string };
/** word/Editor/Comments.js `CComment` */
type EngineComment = { Get_Id(): string; SetRangeStart(id: string): void; SetRangeEnd(id: string): void };
/** word/Editor/Comments.js `ParaComment`: die Marke, an der ein Kommentar anfängt oder endet. */
export type CommentMarkConstructor = new (isStart: boolean, commentId: string) => CommentMark;

/** Wo der Cursor ist (word/Editor/Document.js docpostype_…); Kopfzeilen und Notizen haben eigene Werte. */
const MAIN_TEXT = 0;
const DRAWING = 3;

const isInContentControl = (document: CommentDocument): boolean => {
  const selected = document.GetSelectedElementsInfo();
  return Boolean(selected.GetInlineLevelSdt() ?? selected.GetBlockLevelSdt());
};

/** Führt `run` aus, während `method` an `target` durch `replacement` ersetzt ist. */
const replacing = <O extends object, K extends keyof O, T>(
  target: O,
  method: K,
  replacement: O[K],
  run: () => T,
): T => {
  // Die eigene Eigenschaft verdeckt für diesen Aufruf die Methode am Prototyp.
  target[method] = replacement;
  try {
    return run();
  } finally {
    Reflect.deleteProperty(target, method);
  }
};

/** Führt `run` aus, während `place` auf die Frage nach einem Kommentar mit `answer` antwortet. */
const answering = <T>(place: CanAddComment, answer: boolean, run: () => T): T =>
  replacing(place, "CanAddComment", () => answer, run);

/**
 * Die Zeichnung, die im Text des Dokuments steht: SelectAsText wählt nur dort aus, für ein Bild in einem
 * Textfeld also das Textfeld. Sonst träfe der Kommentar den alten Platz des Cursors.
 */
const inMainText = (drawing: CommentDrawing | null): CommentDrawing | null =>
  drawing?.GetParagraph()?.GetParentShape()?.GetParaDrawing() ?? drawing;

/**
 * Legt mit `add` einen Kommentar um das ganze Element des Absatzes an, in dem die Zeichnung steht, meist ein
 * Lauf und mit ihm der Text darin. Die Engine teilte den Lauf stattdessen genau an der Zeichnung und ersetzte
 * sie durch eine Kopie (Paragraph.js AddComment, Run.js Split2): Kommentare in einem Textfeld gingen verloren,
 * wer darin schrieb, fiel heraus, und kommentierten zwei zugleich, stand sie doppelt da.
 */
const addAroundDrawing = (
  drawing: CommentDrawing,
  Mark: CommentMarkConstructor,
  add: () => string | null,
): string | null => {
  const paragraph = drawing.GetParagraph();
  const position = paragraph?.Get_DrawingObjectContentPos(drawing.GetId())?.Get(0);
  // Nach dem letzten Element, dem Absatzende, darf nichts stehen.
  if (!paragraph || position === undefined || position >= paragraph.Content.length - 1) return null;
  const addMarks = (comment: EngineComment): void => {
    const end = new Mark(false, comment.Get_Id());
    comment.SetRangeEnd(end.GetId());
    paragraph.Internal_Content_Add(position + 1, end);
    const start = new Mark(true, comment.Get_Id());
    comment.SetRangeStart(start.GetId());
    paragraph.Internal_Content_Add(position, start);
    paragraph.Correct_Content();
  };
  drawing.SelectAsText();
  const id = replacing(paragraph, "AddComment", addMarks, add);
  // Bliebe sie als Text ausgewählt, ließe die Engine den nächsten Kommentar selbst zu und teilte doch.
  drawing.SelectAsDrawing();
  return id;
};

/**
 * Legt mit `add` einen Kommentar an und lässt ihn seine Stelle behalten, wenn dort nur der Text fehlt.
 * Nummern einer Liste und nur Ansehen entscheidet weiter die Engine. Beim ganzen Dokument bleibt es in
 * Inhaltssteuerelementen: Gesperrte nehmen keinen Kommentar an, und LibreOffice 24.2 öffnet eine Datei
 * nicht, in der eins um ganze Absätze nur Marken oder ein kommentiertes Bild enthält. Ebenso in leeren
 * Kopfzeilen, Fußzeilen und Notizen: Word übergeht Marken dort (MS-OI29500 2.1.315).
 */
export const addAtPlace = (
  document: CommentDocument,
  Mark: CommentMarkConstructor,
  add: () => string | null,
): string | null => {
  if (document.CanAddComment() || isInContentControl(document)) return add();
  // Ein Textfeld ohne Text am Cursor bekommt den Kommentar als Ganzes; darin überginge ihn Word.
  const drawing =
    document.GetDocPosType() === DRAWING ? inMainText(document.DrawingObjects.getMajorParaDrawing()) : null;
  const paragraph = document.GetDocPosType() === MAIN_TEXT ? document.GetCurrentParagraph() : null;
  const id = drawing ? addAroundDrawing(drawing, Mark, add) : paragraph && answering(paragraph, true, add);
  // Hat gerade jemand anderes den Absatz gesperrt, lehnt die Engine ab (word/api.js asc_addComment). Zum
  // ganzen Dokument nimmt sie den Kommentar auch dann.
  return id ?? answering(document, false, add);
};
