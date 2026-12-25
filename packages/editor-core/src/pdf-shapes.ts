import type { PdfAnnotationInfo, PdfWindow } from "./pdf-types";

/**
 * Gibt einem Vieleck oder Linienzug ohne Punkte einen an der Ecke seines Rahmens. `Vertices` ist Pflicht
 * (ISO 32000-1, Tabelle 178), fehlt aber in manchen Dateien. Ohne ein ganzes Punktepaar scheitert die Engine
 * beim Zeichnen (pdf/src/annotations/polygon.js, polyLine.js RefillGeometry), und das ganze PDF öffnete nicht
 * (#512). Mit einem Punkt zeichnet sie nichts, zeigt aber den Kommentar. Der Punkt steht nach dem Speichern
 * auch in der Datei: Die Engine schreibt dabei auch unveränderte Anmerkungen neu.
 */
export const readShapesWithoutPoints = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const { Polygon, PolyLine } = AscPDF.ANNOTATIONS_TYPES;
  const withPoint = (info: PdfAnnotationInfo): PdfAnnotationInfo =>
    [Polygon, PolyLine].includes(info.type) && (info.Vertices?.length ?? 0) < 2
      ? { ...info, Vertices: [info.rect.x1, info.rect.y1] }
      : info;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    return add.call(this, infos.map(withPoint), firstPage);
  };
};
