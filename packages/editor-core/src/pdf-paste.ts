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

  /**
   * Der Text zum Kopierten. `data` ist der Text selbst, das Element mit dem HTML oder die Fassung der Engine;
   * zu den letzten beiden ist `text` der Text. Manche Programme geben nur HTML mit.
   */
  const textOf = (format: number, data: string | HTMLElement, text: string | undefined) => {
    // biome-ignore lint/performance/useDomNodeTextContent: Nur innerText trennt die Absätze.
    if (typeof data !== "string") return text || (format === HtmlElement ? data.innerText : "");
    return format === Text ? data : text;
  };

  const enter = (text: string): boolean => {
    const doc = api.getPDFDoc();
    // Ein eigener Schritt, sonst nähme Strg+Z auch zurück, was davor getippt wurde. Beim Einfügen führt ihn der
    // Aufrufer; `true` am Ende verwirft ihn, wenn nichts geschah (pdf/api.js `asc_enterText`).
    doc.StartAction(win.AscDFH.historydescription_Document_PasteHotKey);
    const isEntered = api.asc_enterText(
      Array.from(text, (character) => character.codePointAt(0) ?? 0),
      true,
    );
    doc.FinalizeAction(true);
    return isEntered;
  };

  api.asc_PasteData = (format, data, extra, text) => {
    const { Viewer } = api.getPDFDoc();
    // Hat die Vorschau den Fokus, geht es um Seiten, auch wenn daneben ein Feld offen ist.
    if (Viewer.thumbnails?.isInFocus || !isTyping(win, api)) return paste(format, data, extra, text);
    const lines = linesOf(textOf(format, data, text) ?? "");
    if (!lines) return;
    // Nimmt die Engine gerade nichts an, stellt sie das Einfügen zurück und ruft danach wieder hier auf. Aus
    // dem HTML ist der Text dann nicht mehr zu lesen, sie blendet es gleich aus (CommonIframe_PasteEnd).
    if (!Viewer.canInteract()) return paste(Text, lines);
    // Lädt fehlende Schriften und nimmt so lange keine Taste an, sonst käme der Text nach Tab ins nächste Feld.
    win.AscFonts.FontPickerByCharacter.getFontsByString(lines);
    api.pre_Paste([], [], () => {
      // Ein Feld ohne Scrollen nimmt nur an, was ganz hineinpasst (pdf/src/forms/text.js `EnterText`).
      if (!enter(lines) && lines.includes("\n")) enter(lines.replaceAll("\n", " "));
    });
  };
};
