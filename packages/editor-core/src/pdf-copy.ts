import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Kopieren und Ausschneiden im PDF (pdf/api.js `asc_CheckCopy`). Zwei Fehler der Engine werden hier
 * abgefangen:
 *
 * - In einem Formularfeld zeichnet sie den Inhalt, um ihn auch als HTML und in ihrer eigenen Fassung zu
 *   kopieren, und bricht dabei ab (pdf/src/document.js `GetSelectedContent`). In die Zwischenablage kommt
 *   dann nichts (common/clipboard_base.js `Copy_New`). Ein Feld hat nur Text, also genügt der.
 * - Das Kopieren läuft mit abgeschaltetem Verlauf (common/Drawings/Format/Format.js `ExecuteNoHistory`).
 *   Bricht es ab, wie bei Hervorhebungen, Unter- und Durchstreichungen (pdf/src/annotations/base.js
 *   `Copy` kennt sie nicht), bleibt er aus: Was danach entsteht, gilt nicht als Änderung und wird weder
 *   gespeichert noch übertragen.
 */

/** Merkt sich, ob der Verlauf und die Kennungen neuer Objekte an sind; stellt beides so zurück. */
const keepHistory = ({ AscCommon: { History, g_oTableId } }: PdfWindow): (() => void) => {
  const { TurnOffHistory } = History;
  const { m_bTurnOff } = g_oTableId;
  return () => {
    History.TurnOffHistory = TurnOffHistory;
    g_oTableId.m_bTurnOff = m_bTurnOff;
  };
};

/**
 * Was die Engine in diesem Augenblick kopieren kann: in einem Feld den reinen Text, in einem
 * Kennwortfeld nichts, denn dessen Text ist nur auf dem Bildschirm verdeckt (pdf/src/forms/text.js
 * `Recalculate`, SetMaskSymbol). Ausgeschnitten wird dort dann auch nichts. Hat die Vorschau den Fokus,
 * kopiert sie Seiten, auch wenn das Feld daneben noch offen ist (pdf/api.js `asc_CheckCopy`).
 */
const formatsFor = (win: PdfWindow, api: PdfEngineApi, asked: number): number => {
  const { activeForm: field, Viewer } = api.getPDFDoc();
  if (!field?.IsInForm() || Viewer.thumbnails?.isInFocus) return asked;
  return field.IsPassword?.() ? 0 : asked & win.AscCommon.c_oAscClipboardDataFormat.Text;
};

/** Umhüllt `asc_CheckCopy`; die Zwischenablage der Engine ruft es an diesem Objekt auf. */
export const guardCopy = (win: PdfWindow, api: PdfEngineApi): void => {
  const checkCopy = api.asc_CheckCopy.bind(api);
  api.asc_CheckCopy = (clipboard, formats) => {
    const restore = keepHistory(win);
    try {
      checkCopy(clipboard, formatsFor(win, api, formats));
    } finally {
      restore();
    }
  };
};
