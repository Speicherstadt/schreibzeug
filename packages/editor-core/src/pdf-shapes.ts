import type { PdfAnnotationInfo } from "./pdf-note-types";
import type { PdfWindow } from "./pdf-types";

/**
 * Gibt einem Vieleck oder Linienzug ohne Punkte einen an der Ecke seines Rahmens. `Vertices` ist Pflicht
 * (ISO 32000-1, Tabelle 178), fehlt aber in manchen Dateien. Ohne ein ganzes Punktepaar scheitert die Engine
 * beim Zeichnen (pdf/src/annotations/polygon.js, polyLine.js RefillGeometry), und das ganze PDF öffnete nicht
 * (#512). Mit einem Punkt geht es weiter, und der Kommentar steht in der Liste. In die Datei kommt der Punkt,
 * wenn die Form dort kein eigenes Aussehen (`AP`) hat oder jemand sie ändert: Nur dann schreibt die Engine
 * sie neu (pdf/src/annotations/base.js IsNeedWriteOnSave).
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

/** `BORDER_EFFECT_STYLES.cloud` (pdf/src/defines.js) */
const CLOUD = 1;
/** Schwächer zeichnen wir keinen wolkigen Rand: Seine Bögen haben dann einen Radius von knapp 1 mm. */
const WEAKEST_CLOUD = 0.5;

/**
 * Gibt einem wolkigen Rand ohne Stärke eine schwache. `I` ist freiwillig und sonst 0 (ISO 32000-1, Tabelle 167).
 * Die Engine setzt dann alle 0 mm einen Bogen und wird nie fertig, das PDF lud endlos; mit sehr kleinen Werten
 * ebenso (pdf/src/annotations/circle.js generateCloudyGeometry). Beim Einlesen, weil ein Kreis jene Funktion
 * nicht über `AscPDF` aufruft. In die Datei kommt der Wert wie oben der Punkt.
 */
export const readCloudsWithoutStrength = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const withStrength = (info: PdfAnnotationInfo): PdfAnnotationInfo =>
    info.BE?.S === CLOUD && (info.BE.I ?? 0) < WEAKEST_CLOUD
      ? { ...info, BE: { ...info.BE, I: WEAKEST_CLOUD } }
      : info;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    return add.call(this, infos.map(withStrength), firstPage);
  };
};

/**
 * Zeichnet auch einen wolkigen Rand, in dem ein Punkt zweimal hintereinander steht. Die Engine hört dort auf;
 * ist es gleich der erste, hat sie nichts zu zeichnen und scheitert (pdf/src/annotations/circle.js
 * generateCloudyGeometry), auch an einem einzigen Punkt. Bleibt weniger als eine Strecke, bekommt die Form eine
 * leere Geometrie: Ohne eine scheitert die Engine, sobald man auf die Form klickt
 * (common/Drawings/TrackObjects/GeometryEditTrack.js EditShapeGeometryTrack).
 */
export const drawCloudsWithRepeatedPoints = ({
  AscPDF,
  AscFormat,
}: Pick<PdfWindow, "AscPDF" | "AscFormat">): void => {
  const draw = AscPDF.generateCloudyGeometry;
  AscPDF.generateCloudyGeometry = (points, ...rest) => {
    const path = points?.filter(({ x, y }, i) => x !== points[i - 1]?.x || y !== points[i - 1]?.y);
    return path && path.length < 2 ? new AscFormat.Geometry() : draw(path, ...rest);
  };
};

/** Alles, was Formen aus anderen Programmen brauchen, damit ihr PDF öffnet. */
export const repairShapes = (win: Pick<PdfWindow, "AscPDF" | "AscFormat">): void => {
  readShapesWithoutPoints(win);
  readCloudsWithoutStrength(win);
  drawCloudsWithRepeatedPoints(win);
};
