import type { PdfAnnotationInfo, PdfShape, PdfWindow } from "./pdf-types";

/**
 * Löscht den Kommentar an einer Markierung oder Form auch in der Datei. Die Engine lässt einen Text, den es
 * nicht mehr gibt, beim Speichern einfach weg (pdf/src/annotations/base.js RemoveComment, WriteToBinaryBase),
 * und in der Datei blieb der alte stehen: Nach dem nächsten Öffnen war der Kommentar wieder da. Ein leerer Text
 * ersetzt ihn. Eine Form mit leerem Text gilt dafür beim Öffnen als eine ohne Kommentar.
 */
export const removeCommentsInFile = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const { Text, FreeText } = AscPDF.ANNOTATIONS_TYPES;
  // Eine Notiz verschwindet ganz; am Textfeld und an der beschrifteten Linie ist der Text kein Kommentar.
  const hasComment = (info: PdfAnnotationInfo) => ![Text, FreeText].includes(info.type) && !info.Cap;
  const eraseWhenRemoved = (shape: PdfShape) => {
    const write = shape.WriteToBinaryBase;
    shape.WriteToBinaryBase = function (memory) {
      const contents = this._contents;
      this._contents = contents ?? "";
      try {
        write.call(this, memory);
      } finally {
        this._contents = contents;
      }
    };
  };

  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    const read = infos.map((info) =>
      info.Contents === "" && hasComment(info) ? { ...info, Contents: undefined } : info,
    );
    const shapes = add.call(this, read, firstPage);
    const commented = new Set(
      infos.filter((i) => i.Contents !== undefined && hasComment(i)).map((i) => i.AP.i),
    );
    for (const shape of shapes) if (commented.has(shape.GetApIdx() ?? -1)) eraseWhenRemoved(shape);
    return shapes;
  };
};
