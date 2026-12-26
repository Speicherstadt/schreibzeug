import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";
import { isTyping, postponedPastes } from "./pdf-typing";

/**
 * Einfügen in ein Formularfeld oder ein Textfeld zum Anmerken (#519). Beide nehmen nur Text auf, aber die
 * Engine schickt ihn durch dieselben Absätze wie auf einer Seite (common/wordcopypaste.js) und verliert
 * dabei zweierlei:
 *
 * - Aus Text macht sie je Zeile einen Absatz und setzt die Absätze ohne etwas dazwischen wieder zusammen
 *   (pdf/src/document.js `InsertContent`). Aus „eins“ und „zwei“ wird „einszwei“.
 * - Aus HTML macht sie je Absatz eine Form (`htmlPasteSepParagraphs`), und mehrere Formen gehören für sie auf
 *   die Seite (`fPasteHtmlPDFCallback`). Dort nimmt sie hier nur Anmerkungen an, also geht Text meist verloren.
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

const codesOf = (text: string): number[] => Array.from(text, (character) => character.codePointAt(0) ?? 0);

/**
 * Ein Feld ohne Scrollen nimmt nur an, was ganz hineinpasst (pdf/src/forms/text.js `EnterText`). Passen die
 * Zeilen nicht, versucht es dieses eine Mal alles in einer.
 *
 * Beim Ablehnen nimmt das Feld den Schritt im Verlauf zurück und verliert nach Tab die Auswahl, deshalb kommt vor
 * dem zweiten Versuch beides wieder.
 */
const tryInOneLine = (
  field: NonNullable<PdfDocument["activeForm"]>,
  text: string,
  startStep: () => void,
  enter: () => void,
): void => {
  const enterText = field.EnterText;
  field.EnterText = (codes) => {
    const selection = field.content.GetSelectionState();
    if (enterText.call(field, codes)) return true;
    startStep();
    field.content.SetSelectionState(selection);
    return enterText.call(field, codesOf(text.replaceAll("\n", " ")));
  };
  try {
    enter();
  } finally {
    field.EnterText = enterText;
  }
};

/**
 * Ein neuer Schritt im selben Vorgang. Lehnt das Feld ab, weil es voll ist, bleibt der vorige leer stehen; er
 * muss weg wie in `StartAction` (pdf/src/document.js), sonst liefe ein Strg+Z ins Leere. `StartAction` selbst
 * zählte einen Schritt mehr, und so viele nimmt die Engine zurück, wenn sie den Vorgang abbricht.
 */
const restartStep = ({ AscCommon: { History } }: PdfWindow, step: number): void => {
  if (History.Is_LastPointEmpty()) History.Remove_LastPoint();
  History.Create_NewPoint(step);
};

/**
 * Der Text, dessen Schrift noch lädt (#631). Verlässt jemand vorher das Feld, etwa mit einem Klick ins nächste, kommt
 * er noch hinein; die Engine schriebe ihn danach in das Feld, das dann offen ist (word/api.js `pre_Paste`). Ohne die
 * Schrift einzutragen, tut sie auch selbst, wenn sie nicht lädt.
 */
const createWaitingPaste = (api: PdfEngineApi) => {
  const waiting = new Set<() => void>();
  const doc = api.getPDFDoc();
  const leave = doc.BlurActiveObject;
  doc.BlurActiveObject = () => {
    for (const enter of waiting) {
      waiting.delete(enter);
      enter();
    }
    leave.call(doc);
  };
  return (enter: () => void): void => {
    waiting.add(enter);
    api.pre_Paste([], [], () => {
      if (waiting.delete(enter)) enter();
    });
  };
};

/** Umhüllt das Einfügen; die Zwischenablage der Engine ruft es an diesem Objekt auf. */
export const pasteTextIntoFields = (win: PdfWindow, api: PdfEngineApi): void => {
  const paste = api.asc_PasteData.bind(api);
  const enterWithFonts = createWaitingPaste(api);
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

  const enter = (text: string): void => {
    const doc = api.getPDFDoc();
    const { activeForm: field } = doc;
    const step = win.AscDFH.historydescription_Document_PasteHotKey;
    const enterText = () => api.asc_enterText(codesOf(text), true);
    // Ein eigener Schritt, sonst nähme Strg+Z auch zurück, was davor getippt wurde. Beim Einfügen führt ihn der
    // Aufrufer (pdf/api.js `asc_enterText`); `true` am Ende verwirft ihn, wenn nichts geschah.
    doc.StartAction(step);
    if (field?.IsDoNotScroll?.() && text.includes("\n"))
      tryInOneLine(field, text, () => restartStep(win, step), enterText);
    else enterText();
    doc.FinalizeAction(true);
  };

  api.asc_PasteData = (format, data, extra, text) => {
    postponedPastes.delete(api);
    const { Viewer } = api.getPDFDoc();
    // Hat die Vorschau den Fokus, geht es um Seiten, auch wenn daneben ein Feld offen ist.
    if (Viewer.thumbnails?.isInFocus || !isTyping(win, api)) return paste(format, data, extra, text);
    const lines = linesOf(textOf(format, data, text) ?? "");
    // Ohne Text ist es etwa eine kopierte Form: Die Engine setzt sie auf die Seite.
    if (!lines) return paste(format, data, extra, text);
    // Nimmt die Engine gerade nichts an, stellt sie das Einfügen zurück und ruft danach wieder hier auf. Aus
    // dem HTML ist der Text dann nicht mehr zu lesen, sie blendet es gleich aus (CommonIframe_PasteEnd).
    if (!Viewer.canInteract()) {
      postponedPastes.add(api);
      return paste(Text, lines);
    }
    // Lädt fehlende Schriften und nimmt so lange keine Taste an, sonst käme der Text nach Tab ins nächste Feld.
    win.AscFonts.FontPickerByCharacter.getFontsByString(lines);
    enterWithFonts(() => enter(lines));
  };
};
