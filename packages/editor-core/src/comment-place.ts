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
  /** word/Editor/Paragraph/ParaDrawing.js: SelectAsText wählt die Zeichnung wie ein Zeichen im Text aus. */
  DrawingObjects: { getMajorParaDrawing(): { SelectAsText(): void } | null };
};

/** Wo der Cursor ist (word/Editor/Document.js docpostype_…); Kopfzeilen und Notizen haben eigene Werte. */
const MAIN_TEXT = 0;
const DRAWING = 3;

const isInContentControl = (document: CommentDocument): boolean => {
  const selected = document.GetSelectedElementsInfo();
  return Boolean(selected.GetInlineLevelSdt() ?? selected.GetBlockLevelSdt());
};

/** Führt `run` aus, während `place` auf die Frage nach einem Kommentar mit `answer` antwortet. */
const answering = <T>(place: CanAddComment, answer: boolean, run: () => T): T => {
  // Die eigene Eigenschaft verdeckt für diesen Aufruf die Methode am Prototyp.
  place.CanAddComment = () => answer;
  try {
    return run();
  } finally {
    Reflect.deleteProperty(place, "CanAddComment");
  }
};

/**
 * Legt mit `add` einen Kommentar an und lässt ihn seine Stelle behalten, wenn dort nur der Text fehlt.
 * Nummern einer Liste und nur Ansehen entscheidet weiter die Engine. Beim ganzen Dokument bleibt es in
 * Inhaltssteuerelementen: Gesperrte nehmen keinen Kommentar an, und LibreOffice 24.2 öffnet eine Datei
 * nicht, in der eins nur Marken oder ein kommentiertes Bild enthält. Ebenso in leeren Kopfzeilen,
 * Fußzeilen und Notizen: Word übergeht Marken dort (MS-OI29500 2.1.315), und LibreOffice 24.2 öffnet die
 * Datei mit ihnen gar nicht.
 */
export const addAtPlace = (document: CommentDocument, add: () => string | null): string | null => {
  if (document.CanAddComment() || isInContentControl(document)) return add();
  // Setzt die Engine die Marken um ein Bild, ersetzt sie es durch eine Kopie (Run.js Split2). Als Objekt
  // ausgewählt bliebe das alte, und der nächste Befehl ginge ins Leere. Ein Textfeld ohne Text am Cursor
  // bekommt den Kommentar so als Ganzes; darin überginge ihn Word.
  if (document.GetDocPosType() === DRAWING) document.DrawingObjects.getMajorParaDrawing()?.SelectAsText();
  const paragraph = document.GetDocPosType() === MAIN_TEXT ? document.GetCurrentParagraph() : null;
  const id = paragraph && !document.CanAddComment() ? answering(paragraph, true, add) : add();
  // Hat gerade jemand anderes den Absatz gesperrt, lehnt die Engine ab (word/api.js asc_addComment). Zum
  // ganzen Dokument nimmt sie den Kommentar auch dann.
  return id ?? answering(document, false, add);
};
