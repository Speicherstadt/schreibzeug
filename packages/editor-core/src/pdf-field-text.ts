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
