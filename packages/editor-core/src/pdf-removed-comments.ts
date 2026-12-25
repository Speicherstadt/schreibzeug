import type { PdfAnnotationInfo } from "./pdf-note-types";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** Eine Notiz verschwindet ganz; am Textfeld und an der beschrifteten Linie ist der Text kein Kommentar. */
const hasComment = ({ ANNOTATIONS_TYPES }: PdfWindow["AscPDF"], { type, Cap }: PdfAnnotationInfo): boolean =>
  ![ANNOTATIONS_TYPES.Text, ANNOTATIONS_TYPES.FreeText].includes(type) && !Cap;

/**
 * Löscht den Kommentar an einer Markierung oder Form auch in der Datei. Die Engine lässt einen Text, den es
 * nicht mehr gibt, beim Speichern einfach weg (pdf/src/annotations/base.js RemoveComment, WriteToBinaryBase),
 * und in der Datei blieb der alte stehen: Nach dem nächsten Öffnen war der Kommentar wieder da. Ein leerer Text
 * ersetzt ihn, wo in der Datei einer steht. Das sagt die Datei selbst, wie `Save` es für gelöschte Anmerkungen
 * liest: Was jemand anderes angehängt hat, kommt hier nicht durch private_AddAnnotsByInfo
 * (pdf/src/history/documentChanges.js CChangesPDFDocumentEndMergePages).
 */
export const removeCommentsInFile = ({ AscPDF }: Pick<PdfWindow, "AscPDF">, api: PdfEngineApi): void => {
  const doc = api.getPDFDoc();
  const renderer = api.getDocumentRenderer();
  const erasingRemoved =
    <T>(save: () => T) =>
    (): T => {
      const inFile = renderer.file.nativeFile.getAnnotationsInfo();
      const commented = new Set(
        inFile.filter((info) => info.Contents && hasComment(AscPDF, info)).map((info) => info.AP.i),
      );
      const removed = doc.annots.filter(
        (shape) => shape._contents == null && commented.has(shape.GetApIdx() ?? -1),
      );
      for (const shape of removed) shape._contents = "";
      try {
        return save.call(renderer);
      } finally {
        for (const shape of removed) shape._contents = undefined;
      }
    };
  renderer.Save = erasingRemoved(renderer.Save);
  renderer.SaveForSplit = erasingRemoved(renderer.SaveForSplit);
};

/** Eine Form mit leerem Text, von hier oder aus einem anderen Programm, gilt als eine ohne Kommentar. */
export const readEmptyCommentsAsNone = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    const read = infos.map((info) =>
      info.Contents === "" && hasComment(AscPDF, info) ? { ...info, Contents: undefined } : info,
    );
    return add.call(this, read, firstPage);
  };
};
