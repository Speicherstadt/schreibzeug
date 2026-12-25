import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";

type Field = NonNullable<PdfDocument["activeForm"]>;

/** Felder, in die es nach dem Speichern zurückging und in die seither niemand geschrieben hat. */
const returned = new WeakSet<Field>();

/** Ob seit dem letzten Speichern niemand in dieses offene Feld geschrieben hat; dann schneidet das nächste nichts ab. */
export const isJustSaved = (field: Field): boolean => returned.has(field);

/**
 * Speichern lässt einen in dem Formularfeld, in dem man ist (#586). Die Engine verlässt es dabei und kehrt
 * nicht zurück (pdf/src/viewer.js Save → pdf/src/document.js BlurActiveObject): Was man danach tippte, kam
 * nirgends an, und Tab begann wieder beim ersten Feld. Hier geht es danach wieder hinein, wie mit Tab
 * (SelectNextForm), aber ohne zum Feld zu blättern, und im Text zurück an dieselbe Stelle.
 *
 * In den Verlauf des Felds schreibt die Engine erst wieder, wenn jemand tippt. Solange sie es tut, sendet sie
 * nichts (pdf/api.js _autoSaveInner). Der Wert des Felds geht aber erst nach dem Speichern an das Relay, und
 * bis er dort ist und noch einmal gespeichert wurde, gälte er als nicht gespeichert. Kommentare gehören immer
 * in den Verlauf des Dokuments (pdf-history.ts).
 */
export const stayInField = ({ AscPDF, AscDFH }: Pick<PdfWindow, "AscPDF" | "AscDFH">, api: PdfEngineApi) => {
  const doc = api.getPDFDoc();
  const renderer = api.getDocumentRenderer();
  const { text, combobox } = AscPDF.FIELD_TYPES;
  const ofComments = [
    AscDFH.historydescription_Pdf_AddComment,
    AscDFH.historydescription_Document_ChangeComment,
    AscDFH.historydescription_Pdf_RemoveComment,
  ];
  const save = renderer.Save;
  renderer.Save = () => {
    const field = doc.activeForm;
    const content = field && [text, combobox].includes(field.GetType()) ? field.GetDocContent() : null;
    const place = content?.GetContentPosition(false);
    const changes = save.call(renderer);
    if (!field) return changes;

    doc.activeForm = field;
    field.SetInForm(true);
    if (content && place) {
      returned.add(field);
      content.SetContentPosition(place, 0, 0);
      content.RecalculateCurPos();
      doc.GetDrawingDocument().TargetStart(true);
    }
    field.AddToRedraw();
    return changes;
  };

  const writeInField = () => {
    if (doc.activeForm && returned.delete(doc.activeForm)) doc.SetLocalHistory();
  };
  const start = doc.StartAction;
  doc.StartAction = (description, selection) => {
    if (!ofComments.includes(description)) writeInField();
    start.call(doc, description, selection);
  };
  // Eine Eingabemethode schreibt an StartAction vorbei (pdf/src/document.js CPDFCompositeInput).
  const compose = api.Begin_CompositeInput;
  api.Begin_CompositeInput = () => {
    writeInField();
    return compose.call(api);
  };
};
