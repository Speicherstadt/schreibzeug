/**
 * Die Textengine meldet ein Dokument nach den ersten Seiten als geladen und bricht den Rest in kleinen Schritten über
 * einen Timer um, ebenso alles hinter einer Änderung; danach kommt die Seitenzahl in Kopf- und Fußzeilen („1 von 58“)
 * auf den Stand (word/Editor/Document.js ContinueRecalculationLoop, private_RecalculateHdrFtrPageCountUpdate).
 * Gezeichnet wird für ein PDF nur, was bis dahin steht (word/Drawing/DrawingDocument.js ToRendererPart,
 * m_lCountCalculatePages): Direkt nach dem Öffnen war das eine von 58 Seiten (#791).
 */
import type { WordEngineApi } from "./engine-types";
import { onPages } from "./word-mobile-view";

/** word/Editor/Document.js `CDocument`, as far as it lays out on a timer; `Id` is the timer, null without one. */
export type LayingOutDocument = {
  FullRecalc: { Id: number | null };
  HdrFtrRecalc: { Id: number | null };
  /** Angehalten, ohne Timer, bis etwa das Bild einer anderen Person geladen ist (PauseRecalculate). */
  RecalcInfo: { Paused: boolean };
  ContinueRecalculationLoop(timer: number): void;
  private_RecalculateHdrFtrPageCountUpdate(): void;
};

/** Die Timer gehören dem Rahmen der Engine. */
type LayoutWindow = Pick<Window, "clearTimeout" | "closed">;

/** So lange darf der Umbruch dauern; 477 Seiten brauchten in der Messung 7 Sekunden. */
const LIMIT_MS = 120_000;

/** Macht den nächsten Schritt gleich statt mit dem Timer; `false`, wenn nichts mehr aussteht. */
const layOutNext = (win: LayoutWindow, document: LayingOutDocument): boolean => {
  const { FullRecalc, HdrFtrRecalc } = document;
  if (FullRecalc.Id !== null) {
    win.clearTimeout(FullRecalc.Id);
    document.ContinueRecalculationLoop(FullRecalc.Id);
    return true;
  }
  if (HdrFtrRecalc.Id === null) return false;
  win.clearTimeout(HdrFtrRecalc.Id);
  document.private_RecalculateHdrFtrPageCountUpdate();
  return true;
};

/** Lässt den Browser zeichnen und Eingaben annehmen. Anders als einen Timer bremst er das im Hintergrund nicht. */
const breathe = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** Solange die Engine selbst auf etwas wartet, gibt es nichts zu tun. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

/** Bricht das Dokument fertig um, ohne die Oberfläche anzuhalten; wirft, wenn es kein Ende nimmt. */
export const layOutFully = async (
  win: LayoutWindow,
  document: LayingOutDocument,
  limitMs = LIMIT_MS,
): Promise<void> => {
  const end = performance.now() + limitMs;
  while (layOutNext(win, document) || document.RecalcInfo.Paused) {
    if (performance.now() > end) throw new Error("The document was not laid out in time.");
    await (document.RecalcInfo.Paused ? pause() : breathe());
    if (win.closed) throw new Error("The document was closed.");
  }
};

/** Dasselbe ohne Pause, wo die Engine gerade nur für einen Moment auf die Seiten umgestellt ist. */
export const layOutFullyNow = (win: LayoutWindow, document: LayingOutDocument): void => {
  while (layOutNext(win, document));
};

/** Was ein Textdokument für ein PDF braucht (document.ts PdfDrawing). */
export const pagesForPdf = {
  /** Die Mobilansicht hat einen eigenen Umbruch; den der Seiten macht onPages in einem Zug. */
  layOut: async (api: WordEngineApi, win: LayoutWindow): Promise<void> => {
    if (!api.WordControl.IsReaderMode()) await layOutFully(win, api.WordControl.m_oLogicDocument);
  },
  printCommands: (api: WordEngineApi, win: LayoutWindow): Uint8Array =>
    onPages(api, () => {
      layOutFullyNow(win, api.WordControl.m_oLogicDocument);
      return api.WordControl.m_oDrawingDocument.ToRendererPart(true, true);
    }),
};
