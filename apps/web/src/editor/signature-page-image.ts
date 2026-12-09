import type { PdfEditor } from "@schreibzeug/editor-core";
import type { ShownPage } from "@schreibzeug/pdf-sign";

/** Auflösung der Seitenbilder im Dialog: A4 wird etwa 800 Pixel breit. */
const DPI = 96;

/**
 * Ein Bild der Seite, wie ein Leser sie zeigt. Die Engine malt die Seite ungedreht
 * (pdf/src/file.js `CFile.getPage`; die Drehung wendet erst ihre Ansicht an, viewer.js `blitPageToCtx`),
 * also wird hier um /Rotate im Uhrzeigersinn gedreht (ISO 32000-1 Tabelle 30), wie pdf-sign die
 * Felder liest (`shownPages`). Null, wenn die Engine die Seite nicht malt: Eine Seite, die im selben
 * Lauf eingefügt wurde, hat kein `originIndex` (pdf/src/document.js), `getPage` gibt dann null.
 */
export const shownPageImage = (pages: PdfEditor["pages"], index: number, shown: ShownPage): string | null => {
  const drawn = pages.render(index, DPI);
  if (!drawn) return null;
  if (shown.rotation === 0) return drawn.toDataURL("image/png");
  const turned = shown.rotation === 90 || shown.rotation === 270;
  const canvas = document.createElement("canvas");
  canvas.width = turned ? drawn.height : drawn.width;
  canvas.height = turned ? drawn.width : drawn.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const moves = {
    90: () => context.translate(canvas.width, 0),
    180: () => context.translate(canvas.width, canvas.height),
    270: () => context.translate(0, canvas.height),
  };
  moves[shown.rotation]();
  context.rotate((shown.rotation * Math.PI) / 180);
  context.drawImage(drawn, 0, 0);
  return canvas.toDataURL("image/png");
};
