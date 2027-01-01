import type { PdfTypedField } from "./pdf-form-types";
import type { PdfWindow } from "./pdf-types";

/** Was in ein Text-Formularfeld kommt, kommt ganz an, und was nicht hineinpasst, fehlt am Ende. */

const codesOf = (text: string): number[] => Array.from(text, (character) => character.codePointAt(0) ?? 0);

/**
 * Vom Eingefügten bleibt in einem Feld mit Zeichenlimit der Anfang, wie beim Tippen (#630). Die Engine schneidet vorne
 * ab, was zu viel ist (pdf/src/forms/text.js `clipEnterChars`): Aus „0123456789ABC“ wurde „3456789ABC“.
 *
 * Umbrüche zählen mit, `MaxLen` ist die Länge des Texts (ISO 32000-1, Tabelle 229). Die Engine zählt sie beim
 * Verlassen des Felds auch (`UpdateDisplayValue`), beim Eingeben aber nicht: Danach fehlten die letzten Zeichen.
 */
export const keepBeginningOfLongText = ({ AscPDF, AscWord }: Pick<PdfWindow, "AscPDF" | "AscWord">): void => {
  const { GraphemesCounter: counter } = AscWord;
  AscPDF.CTextField.prototype.clipEnterChars = function (codes) {
    const limit = this.GetCharLimit();
    if (limit === 0) return codes;
    const style = this.content.GetCalculatedTextPr();
    const surplus = counter.GetCount(codesOf(this.content.getAllText()), style) - limit;
    if (surplus <= 0) return codes;
    return counter.Trim(codes, Math.max(0, counter.GetCount(codes, style) - surplus), style);
  };
};

const WIDE = /[\u{10000}-\u{10FFFF}]/u;

/**
 * Die Engine zählt die Auswahl für das Skript in UTF-16, setzt sie danach aber nach Zeichen (pdf/src/forms/text.js
 * `CalcDocPos`): Hinter einem Emoji lag sie falsch oder nach dem Ende des Texts, und der Editor fiel aus. Beginnt sie
 * mitten in einem Zeichen, etwa bei der Rücktaste, gehört es ganz dazu.
 */
const placesOf = (text: string, start: number, end: number): [number, number] => {
  const isInside = /^[\uDC00-\uDFFF]/.test(text.slice(start));
  return [codesOf(text.slice(0, isInside ? start - 1 : start)).length, codesOf(text.slice(0, end)).length];
};

/** Vor jeder Eingabe fragt die Engine das Skript des Felds, auch wenn es keines hat (`DoKeystrokeAction`). */
const checkWideCharacters = (field: PdfTypedField): void => {
  // Je Hälfte eines Zeichens ein Wert ergibt es im Text für das Skript wieder ganz.
  const check = field.DoKeystrokeAction;
  field.DoKeystrokeAction = function (codes, ...rest) {
    const text = codes?.map((code) => String.fromCodePoint(code)).join("");
    const halves =
      text === undefined ? codes : Array.from({ length: text.length }, (_, at) => text.charCodeAt(at));
    return check.call(this, halves, ...rest);
  };

  const place = field.CalcDocPos;
  field.CalcDocPos = function (start, end) {
    const text = this.content.getAllText();
    return place.call(this, ...(WIDE.test(text) ? placesOf(text, start, end) : ([start, end] as const)));
  };
};

/**
 * Zeichen jenseits von U+FFFF bleiben, was sie sind, etwa Emojis und seltene chinesische Namen (#515). Die Engine
 * setzt Text an drei Stellen mit `String.fromCharCode` aus ganzen Codepunkten zusammen und schneidet sie dabei ab: Aus
 * U+1F600 wurde U+F600.
 */
export const keepWideCharacters = ({ AscPDF, AscWord }: Pick<PdfWindow, "AscPDF" | "AscWord">): void => {
  // Beim Lesen des Texts (word/Editor/Run.js `Get_Text`), auch in einem Textfeld auf der Seite. Alles andere liest
  // sie weiter selbst, Stück für Stück.
  const run = AscWord.CRun.prototype;
  const read = run.Get_Text;
  const isWide = (item: { GetCodePoint?(): number }) => (item.GetCodePoint?.() ?? 0) > 0xffff;
  run.Get_Text = function (into) {
    if (!this.Content.some(isWide)) return read.call(this, into);
    for (const item of this.Content) {
      if (into.Text === null) return;
      if (isWide(item)) into.Text += String.fromCodePoint(item.GetCodePoint?.() ?? 0);
      else read.call(Object.create(this, { Content: { value: [item] } }), into);
    }
  };

  // Beim Übernehmen (pdf/src/forms/text.js `UpdateDisplayValue`), nur bei Textfeldern und nur, um auf das Zeichenlimit
  // zu kürzen. Das gilt schon beim Eingeben und danach noch einmal (textBoxContent.js `replaceAllText`); ist es für
  // sie kein Textfeld, überspringt sie die Stelle.
  const field = AscPDF.CTextField.prototype;
  const show = field.UpdateDisplayValue;
  field.UpdateDisplayValue = function (text) {
    if (typeof text !== "string" || !WIDE.test(text)) return show.call(this, text);
    this.GetType = () => Number.NaN;
    try {
      show.call(this, text);
    } finally {
      Reflect.deleteProperty(this, "GetType");
    }
  };

  // Das Kombifeld hat eigene Kopien der beiden Methoden (pdf/src/forms/combobox.js).
  for (const { prototype } of [AscPDF.CTextField, AscPDF.CComboBoxField]) checkWideCharacters(prototype);
};

/**
 * In ein mehrzeiliges Feld ohne Scrollen passt immer eine Zeile, auch wenn ihre Schrift höher ist als das Feld (#628).
 * So steht es auch über `IsTextOutOfForm` der Engine (pdf/src/forms/text.js), sie misst aber nur die Höhe: Mit 12 pt in
 * einem 14 pt hohen Feld nahm `EnterText` jeden Buchstaben zurück. Eine automatische Größe passt sie vorher an.
 */
export const alwaysFitFirstLine = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const field = AscPDF.CTextField.prototype;
  const measure = field.IsTextOutOfForm;
  field.IsTextOutOfForm = function (content) {
    const out = measure.call(this, content);
    return content.GetElement(0).GetLinesCount() === 1 ? { ...out, ver: false } : out;
  };
};

/** Alles davon, sobald die Klassen der Engine da sind. */
export const keepWholeText = (win: PdfWindow): void => {
  keepBeginningOfLongText(win);
  keepWideCharacters(win);
  alwaysFitFirstLine(win);
};
