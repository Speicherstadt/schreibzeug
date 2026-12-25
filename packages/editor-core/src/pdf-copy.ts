import type { EngineClipboard, PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Kopieren und Ausschneiden im PDF. Die Engine holt sich dafür den Inhalt mit `asc_CheckCopy` und löscht
 * ihn mit `asc_SelectionCut` (pdf/api.js; aufgerufen aus common/clipboard_base.js, mit der Clipboard-API
 * in `Copy_New`, sonst im Ereignis in `_private_oncopy` und `_private_oncut`). Zwei Fehler der Engine
 * werden hier abgefangen:
 *
 * - In einem Formularfeld zeichnet sie den Inhalt, um ihn auch als HTML und in ihrer eigenen Fassung zu
 *   kopieren, und bricht dabei ab (pdf/src/document.js `GetSelectedContent2`). In die Zwischenablage
 *   kommt dann nichts. Ein Feld hat nur Text, also genügt der.
 * - Markierungen im Text, von der Hervorhebung bis zur noch nicht angewendeten Schwärzung, kann sie
 *   nicht kopieren (pdf/src/annotations/base.js `Copy` kennt sie nicht) und bricht ebenso ab. Sie werden
 *   deshalb gar nicht erst angefragt, auch nicht zusammen mit anderen Anmerkungen. Beginnt markierter Text
 *   der Seite auf einer solchen Markierung (pdf/src/viewer.js `canSelectPageText`), kommt der Text.
 *
 * Kopiert wird mit abgeschaltetem Verlauf (common/Drawings/Format/Format.js `ExecuteNoHistory`). Nach
 * einem Abbruch bliebe er aus: Was danach entsteht, gälte nicht als Änderung und würde weder gespeichert
 * noch übertragen. Falls die Engine an anderer Stelle abbricht, stellt `keepHistory` ihn zurück.
 */

/** Merkt sich, ob der Verlauf und die Kennungen neuer Objekte an sind; stellt beides so zurück. */
export const keepHistory = ({ AscCommon: { History, g_oTableId } }: PdfWindow): (() => void) => {
  const { TurnOffHistory } = History;
  const { m_bTurnOff } = g_oTableId;
  return () => {
    History.TurnOffHistory = TurnOffHistory;
    g_oTableId.m_bTurnOff = m_bTurnOff;
  };
};

/**
 * Was die Engine kopieren würde (pdf/api.js `asc_CheckCopy`, pdf/src/document.js `GetActiveObject`): Hat
 * die Vorschau den Fokus, sind es Seiten, auch wenn daneben ein Feld offen ist. Aus einem Kennwortfeld
 * kommt nichts, denn sein Text ist nur auf dem Bildschirm verdeckt (pdf/src/forms/text.js `Recalculate`,
 * SetMaskSymbol). Markierungen im Text sind alle, die von CAnnotationTextMarkup erben
 * (pdf/src/annotations/highlights.js); was mit der Strg-Taste dazukommt, steht nur in der Auswahl.
 */
const sourceOf = (api: PdfEngineApi): "text" | "pageText" | "nothing" | "other" => {
  const doc = api.getPDFDoc();
  const { activeForm, mouseDownAnnot, Viewer } = doc;
  if (Viewer.thumbnails?.isInFocus) return "other";
  if (activeForm?.IsInForm()) return activeForm.IsPassword?.() ? "nothing" : "text";
  const chosen = [mouseDownAnnot, ...doc.GetController().selectedObjects];
  if (!chosen.some((object) => object?.IsTextMarkup?.())) return "other";
  return Viewer.file.isSelectionUse() ? "pageText" : "nothing";
};

/**
 * Der Text eines Felds, wie ihn andere Programme erwarten: Die Engine trennt Zeilen mit einem einzelnen
 * CR und hängt am Ende eines Absatzes CR LF an, wenn er bis dorthin markiert ist.
 */
const plainText = (text: string): string => text.replace(/\r\n$/, "").replace(/\r\n?/g, "\n");

/** Umhüllt beide Aufrufe; die Zwischenablage der Engine ruft sie an diesem Objekt auf. */
export const guardCopy = (win: PdfWindow, api: PdfEngineApi): void => {
  const checkCopy = api.asc_CheckCopy.bind(api);
  const cut = api.asc_SelectionCut.bind(api);
  const { Text, Html } = win.AscCommon.c_oAscClipboardDataFormat;

  // Das Dokument fragt das Feld selbst. `asc_CheckCopy` fragt die Auswahl auf den Seiten, und dort steht
  // ein Feld nur nach einem Klick, nicht nach der Tabulatortaste (pdf/src/document.js SelectNextForm).
  const copyText = (clipboard: EngineClipboard, formats: number) => {
    if (formats & Text) clipboard.pushData(Text, plainText(api.getPDFDoc().GetSelectedText(false, {}) ?? ""));
  };

  // Wie die Engine selbst, wenn keine Anmerkung angeklickt ist (pdf/api.js asc_CheckCopy).
  const copyPageText = (clipboard: EngineClipboard, formats: number) => {
    const selected = { Text: "" };
    const html = api.getDocumentRenderer().Copy(selected);
    if (formats & Text) clipboard.pushData(Text, selected.Text);
    if (formats & Html) clipboard.pushData(Html, html);
  };

  api.asc_CheckCopy = (clipboard, formats) => {
    const source = sourceOf(api);
    if (source === "nothing") return;
    if (source === "pageText") return copyPageText(clipboard, formats);
    const restore = keepHistory(win);
    try {
      if (source === "text") copyText(clipboard, formats);
      else checkCopy(clipboard, formats);
    } finally {
      restore();
    }
  };
  // Im Ereignis löscht die Engine auch, wenn nichts kopiert wurde. Text der Seite lässt sich nicht löschen;
  // die angeklickte Markierung darunter bleibt.
  api.asc_SelectionCut = () => {
    const source = sourceOf(api);
    if (source !== "nothing" && source !== "pageText") cut();
  };
};
