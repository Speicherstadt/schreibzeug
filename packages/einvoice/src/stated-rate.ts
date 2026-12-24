import { parseRate } from "./german";
import type { BasisPoints } from "./types";

/** Umsatzsteuer als eigenes Wort, nicht die USt-IdNr. */
const VAT = "(?<!\\p{L})(?:Umsatzsteuer|USt|MwSt|Mehrwertsteuer)(?!\\.?-?\\s?Id)\\.?";
/** Ein Satz bis 99,99 mit seinem Prozentzeichen, nie ab der Mitte einer Zahl ("7.0 %" ist nicht 0 %). */
const PERCENT = "(?<![\\d,]|\\d\\.)\\d{1,2}(?:[.,]\\d{1,2})?\\s*%";
/** "7 %", "7 % und 19 %", "7 % / 19 %"; begrenzt, sonst wächst die Laufzeit bei langen Reihen quadratisch. */
const PERCENTS = `${PERCENT}(?:\\s*(?:/|und|oder|sowie|bzw\\.?)\\s*${PERCENT}){0,3}`;
/**
 * "2 % Skonto" und "50 % bei Auftragserteilung" sind kein Steuersatz; in "7 % Skonto 2 %" gehört der Nachlass
 * zur zweiten Zahl, und in der nächsten Zeile einer Zelle steht etwas Neues.
 */
const NOT_VAT =
  "(?![^\\S\\n\\t]*(?:Skonto|[\\p{L}-]*rabatt|\\p{L}*nachlass|Anzahlung|Vorkasse|Vorauszahlung|bei\\s+(?:Auftrag|Bestellung|Vertrag|Abnahme|Fertigstellung))(?![^%\\d,;]{0,15}[\\d.,]{1,5}\\s?%))";
const REDUCED = "(?:ermäßigt(?:e[rn]?)?\\s+)?";
/** "Umsatzsteuer: 7 %", "USt (7 %)", "USt · 7 %" (Tabelle), "Mehrwertsteuer von 7 %", "7 % gesetzl. USt". */
const RATE_AFTER = `${VAT}(?:-?Satz|-Betrag)?[\\s:(·]*${REDUCED}(?:(?:in\\s+Höhe\\s+)?von\\s+|derzeit\\s+)?${PERCENTS}${NOT_VAT}`;
/** In "Rabatt 10 % (USt 19 %)" gehört die Umsatzsteuer zur Zahl danach, in "7 % USt, 19 % USt" zu der davor. */
const RATE_BEFORE = `${PERCENTS}[\\s(]*${REDUCED}(?:gesetzl(?:\\.|iche[rn]?)\\s*)?${VAT}(?![\\s:(·]*${PERCENT}${NOT_VAT}(?!\\s*${VAT}))`;
const TAX_RATE = new RegExp(`${RATE_AFTER}|${RATE_BEFORE}`, "giu");
/** Ein Prozentzeichen, das zu keinem Nachlass gehört, auch nicht als Überschrift "Rabatt %". */
const OTHER_PERCENT = `(?<!(?:rabatt|skonto|nachlass)\\s?)%${NOT_VAT}`;
/** Umsatzsteuer und nicht weit davon ein solches Prozentzeichen: ein Satz, lesbar oder nicht. */
const NAMED_RATE = new RegExp(`${VAT}[^%]{0,30}${OTHER_PERCENT}|${OTHER_PERCENT}[^%]{0,30}${VAT}`, "iu");

/**
 * Der Steuersatz, den das Dokument nennt: 19 %, wenn es keinen nennt; offen, wenn es mehrere sind oder er
 * sich nicht lesen lässt, damit keine Position still einen falschen bekommt.
 */
export const statedRate = (texts: string[]): BasisPoints | undefined => {
  const found = texts.flatMap((text) =>
    [...text.matchAll(TAX_RATE)].flatMap(([rates]) => (rates.match(/[\d.,]+(?=\s*%)/g) ?? []).map(parseRate)),
  );
  const [rate, ...others] = new Set(found);
  if (rate === undefined) return texts.some((text) => NAMED_RATE.test(text)) ? undefined : 1900;
  return others.length === 0 ? rate : undefined;
};
