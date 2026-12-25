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
  GetCurrentParagraph(): CommentParagraph | null;
  GetSelectedElementsInfo(): { GetInlineLevelSdt(): object | null; GetBlockLevelSdt(): object | null };
  DrawingObjects: { getMajorParaDrawing(): CommentDrawing | null };
  /** Ob diese Person Änderungen verfolgt; bei `null` gilt die Einstellung des Dokuments. */
  GetLocalTrackRevisions(): boolean | null;
  SetLocalTrackRevisions(isTracking: boolean | null): void;
  /** Auswahl und Cursor, auch im Text eines Textfelds. */
  GetSelectionState(): unknown[];
  SetSelectionState(state: unknown[]): void;
  UpdateInterface(): void;
  UpdateSelection(): void;
};
/** word/Editor/Paragraph/ParaDrawing.js `ParaDrawing`, so weit es diese Datei braucht. */
type CommentDrawing = {
  GetId(): string;
  /** Wählt die Zeichnung wie ein Zeichen im Text aus; nur so lässt die Engine einen Kommentar zu. */
  SelectAsText(): void;
  GetParagraph(): CommentParagraph | null;
};
/** word/Editor/Paragraph.js `Paragraph`, so weit es diese Datei braucht. */
type CommentParagraph = CanAddComment & {
  /** Läufe, Links, Marken … */
  Content: readonly { Content?: readonly unknown[] }[];
  AddComment(comment: EngineComment): void;
  GetParentShape(): { GetParaDrawing(): CommentDrawing | null } | null;
  /** Wo im Absatz der Cursor steht. */
  Get_ParaContentPos(isSelection: boolean, isStart: boolean): ContentPosition;
  Get_DrawingObjectContentPos(id: string): ContentPosition | null;
  Internal_Content_Add(position: number, item: CommentMark): void;
  Correct_Content(): void;
};
/** Auf Ebene 0 die Stelle in `Content` des Absatzes, auf Ebene 1 die in dessen Element. */
type ContentPosition = { Get(depth: number): number };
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

/**
 * Führt `run` aus, ohne Änderungen zu verfolgen. Neben die Marken setzt die Engine leere Läufe (Paragraph.js
 * Correct_Content); verfolgt stünden sie als Einfügung in der Datei, und LibreOffice zeigt sie an.
 */
const untracked = <T>(document: CommentDocument, run: () => T): T => {
  const isTracking = document.GetLocalTrackRevisions();
  document.SetLocalTrackRevisions(false);
  try {
    return run();
  } finally {
    document.SetLocalTrackRevisions(isTracking);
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
 * Legt mit `add` einen Kommentar um das ganze Element des Absatzes an der Stelle `position` an, meist ein Lauf.
 * Die Engine teilte ihn stattdessen genau am Cursor oder an der Zeichnung und ersetzte, was dahinter steht, durch
 * eine Kopie (Paragraph.js AddComment, Run.js Split2). Kommentierten zwei zugleich, stand es doppelt da; bei
 * einem Textfeld gingen die Kommentare darin verloren, und wer darin schrieb, fiel heraus.
 */
const addAroundElement = (
  paragraph: CommentParagraph,
  position: number,
  Mark: CommentMarkConstructor,
  add: () => string | null,
): string | null => {
  const addMarks = (comment: EngineComment): void => {
    const end = new Mark(false, comment.Get_Id());
    comment.SetRangeEnd(end.GetId());
    paragraph.Internal_Content_Add(position + 1, end);
    const start = new Mark(true, comment.Get_Id());
    comment.SetRangeStart(start.GetId());
    paragraph.Internal_Content_Add(position, start);
    paragraph.Correct_Content();
  };
  return replacing(paragraph, "AddComment", addMarks, add);
};

/** Ob im Absatz auf das Element an der Stelle `position` noch eine Marke folgen darf; das letzte ist sein Ende. */
const fitsMarkAfter = (paragraph: CommentParagraph, position: number): boolean =>
  position < paragraph.Content.length - 1;

const addToDrawing = (
  document: CommentDocument,
  drawing: CommentDrawing,
  Mark: CommentMarkConstructor,
  add: () => string | null,
): string | null => {
  const paragraph = drawing.GetParagraph();
  const position = paragraph?.Get_DrawingObjectContentPos(drawing.GetId())?.Get(0);
  if (!paragraph || position === undefined || !fitsMarkAfter(paragraph, position)) return null;
  const selection = document.GetSelectionState();
  drawing.SelectAsText();
  // Vor dem Kommentar merkt sich die Engine die Auswahl fürs Rückgängigmachen (word/Editor/History.js
  // Create_NewPoint). Merkte sie sich die Zeichnung als Text, ersetzte danach die nächste Taste das Bild.
  const id = replacing(
    document,
    "GetSelectionState",
    () => selection,
    () => addAroundElement(paragraph, position, Mark, add),
  );
  // Bliebe sie als Text ausgewählt, ließe die Engine den nächsten Kommentar selbst zu und teilte doch. Und wer
  // im Textfeld schreibt, schreibt dort weiter; als Objekt ausgewählt, löschte die Rücktaste es.
  document.SetSelectionState(selection);
  document.UpdateInterface();
  document.UpdateSelection();
  return id;
};

const addAtCursor = (
  paragraph: CommentParagraph,
  Mark: CommentMarkConstructor,
  add: () => string | null,
): string | null => {
  const cursor = paragraph.Get_ParaContentPos(false, false);
  const position = cursor.Get(0);
  const rest = (paragraph.Content[position]?.Content?.length ?? 0) - cursor.Get(1);
  // Am Ende eines Laufs teilt die Engine, ohne etwas zu kopieren, und trifft genau den Cursor.
  const isSplitSafe = rest <= 0 || !fitsMarkAfter(paragraph, position);
  return answering(paragraph, true, () =>
    isSplitSafe ? add() : addAroundElement(paragraph, position, Mark, add),
  );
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
  const id = untracked(document, () =>
    drawing ? addToDrawing(document, drawing, Mark, add) : paragraph && addAtCursor(paragraph, Mark, add),
  );
  // Hat gerade jemand anderes den Absatz gesperrt, lehnt die Engine ab (word/api.js asc_addComment). Zum
  // ganzen Dokument nimmt sie den Kommentar auch dann.
  return id ?? answering(document, false, add);
};
