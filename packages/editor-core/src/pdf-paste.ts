import type { PdfEngineApi, PdfWindow } from "./pdf-types";
import { isTyping } from "./pdf-typing";

/**
 * Einfügen in ein Formularfeld oder ein Textfeld zum Anmerken (#519). Beide nehmen nur Text auf, aber die
 * Engine schickt ihn durch dieselben Absätze wie auf einer Seite (common/wordcopypaste.js) und verliert
 * dabei zweierlei:
 *
 * - Aus Text macht sie je Zeile einen Absatz und setzt die Absätze ohne etwas dazwischen wieder zusammen
 *   (pdf/src/document.js `InsertContent`). Aus „eins“ und „zwei“ wird „einszwei“.
 * - Aus HTML macht sie je Absatz eine Form (`htmlPasteSepParagraphs`), und mehrere Formen gehören für sie auf
 *   die Seite (`fPasteHtmlPDFCallback`). Dort darf hier niemand etwas einfügen, also kommt nichts an.
 *
 * Deshalb bekommt das Feld den Text gleich, auf dem Weg, den die Engine für getippten Text hat. Umbrüche
 * behandelt sie dort richtig: Im mehrzeiligen Feld bleiben sie, sonst werden sie zu Leerzeichen
 * (pdf/src/forms/textBoxContent.js und pdf/src/annotations/freeText.js, `EnterText`).
 */

/**
 * Der Text mit einem Zeichen je Umbruch, denn die Engine macht aus CR und LF je einen. Der letzte fällt weg
 * wie bisher: Eine kopierte Zelle oder ganze Zeile endet mit einem.
 */
const linesOf = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/\n$/, "");

/** Umhüllt das Einfügen; die Zwischenablage der Engine ruft es an diesem Objekt auf. */
export const pasteTextIntoFields = (win: PdfWindow, api: PdfEngineApi): void => {
  const paste = api.asc_PasteData.bind(api);
  const { Text, HtmlElement } = win.AscCommon.c_oAscClipboardDataFormat;

  /** Der Text zum Kopierten; manche Programme geben nur HTML mit, und die Fassung der Engine ist kein Text. */
  const textOf = (format: number, data: string | HTMLElement, text: string | undefined) => {
    // biome-ignore lint/performance/useDomNodeTextContent: Nur innerText trennt die Absätze.
    if (typeof data !== "string") return text || (format === HtmlElement ? data.innerText : "");
    return format === Text ? data : text;
  };

  const enter = (text: string) => {
    const doc = api.getPDFDoc();
    // Ein eigener Schritt, sonst nähme Strg+Z auch zurück, was davor getippt wurde. Beim Einfügen führt ihn der
    // Aufrufer; `true` am Ende verwirft ihn, wenn nichts geschah (pdf/api.js `asc_enterText`).
    doc.StartAction(win.AscDFH.historydescription_Document_PasteHotKey);
    api.asc_enterText(
      Array.from(text, (character) => character.codePointAt(0) ?? 0),
      true,
    );
    doc.FinalizeAction(true);
  };

  api.asc_PasteData = (format, data, extra, text) => {
    const doc = api.getPDFDoc();
    // Nimmt die Engine gerade nichts an, stellt sie das Einfügen zurück und ruft danach wieder hier auf. Hat
    // die Vorschau den Fokus, geht es um Seiten, auch wenn daneben ein Feld offen ist.
    if (!doc.Viewer.canInteract() || doc.Viewer.thumbnails?.isInFocus || !isTyping(win, api))
      return paste(format, data, extra, text);
    const lines = linesOf(textOf(format, data, text) ?? "");
    if (!lines) return;
    // Bis die Schriften da sind, nimmt ein Feld keinen Text an (pdf/src/document.js getTextController).
    win.AscFonts.FontPickerByCharacter.getFontsByString(lines);
    if (doc.checkFonts([], () => enter(lines))) enter(lines);
  };
};
