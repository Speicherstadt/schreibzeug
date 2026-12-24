import { parseRate } from "./german";
import type { BasisPoints } from "./types";

/** Umsatzsteuer als eigenes Wort, nicht die USt-IdNr. */
const VAT = "(?<!\\p{L})(?:Umsatzsteuer|USt|MwSt|Mehrwertsteuer)(?!\\.?-?\\s?Id)\\.?";
const NUMBER = "(?<![\\d,]|\\d\\.)\\d{1,2}(?:[.,]\\d{1,2})?";
/** Ein Satz bis 99,99 mit seinem Prozentzeichen, nie ab der Mitte einer Zahl ("7.0 %" ist nicht 0 %). */
const PERCENT = `${NUMBER}\\s*%`;
const JOINT = `(?:${PERCENT}\\s*[/,+&\\n]|${NUMBER}\\s*(?:%\\s*)?(?:/|und|oder|sowie|bzw\\.?))\\s*`;
/** "7 %", "7 % und 19 %", "7 bzw. 19 %"; begrenzt, sonst wächst die Laufzeit bei langen Reihen quadratisch. */
const PERCENTS = `(?:${JOINT}){0,3}${PERCENT}`;
/**
 * "2 % Skonto" und "50 % bei Auftragserteilung" sind kein Steuersatz; in "7 % Skonto 2 %" gehört der Nachlass
 * zur zweiten Zahl, und in der nächsten Zeile einer Zelle steht etwas Neues.
 */
const notVat = (unit: string) =>
  `(?![^\\S\\n\\t]*(?:Skonto|[\\p{L}-]*rabatt|\\p{L}*nachlass|Anzahlung|Vorkasse|Vorauszahlung|bei\\s+(?:Auftrag|Bestellung|Vertrag|Abnahme|Fertigstellung))(?!(?:(?!und|/)[^%\\d,;]){0,15}[\\d.,]{1,9}\\s?${unit}))`;
const REDUCED = "(?:ermäßigt(?:e[rn]?)?\\s+)?";
/** "Umsatzsteuer: 7 %", "USt (7 %)", "USt · 7 %" (Tabelle), "Mehrwertsteuer von 7 %". */
const RATE_AFTER = `${VAT}(?:-?Satz|-Betrag)?[\\s:(·]*${REDUCED}(?:(?:in\\s+Höhe\\s+)?von\\s+|derzeit\\s+)?${PERCENTS}${notVat("%")}`;
/** "Rabatt 10 %" vor der Zahl; in "2 % Skonto, 7 % USt" gehört der Nachlass zu der davor. */
const DISCOUNT_BEFORE =
  "(?=\\d)(?<!(?<!%\\s{0,3}[\\p{L}-]{0,20})(?:rabatt|skonto|nachlass|anzahlung|abschlag)[^\\S\\n]{0,2}[:(]?[^\\S\\n]{0,2})";
/** In einer neuen Zeile oder Klammer steht die Umsatzsteuer mit ihrem eigenen Satz: "Provision 15 % (USt 19 %)". */
const OWN_RATE = `\\s*[\\n(]\\s*${VAT}[^\\S\\n:]*:?[^\\S\\n]*${PERCENT}`;
/** "7 % USt", "7 % gesetzl. USt", nicht "Rabatt 10 % (USt 19 %)". */
const RATE_BEFORE = `${DISCOUNT_BEFORE}${PERCENTS}(?!${OWN_RATE})[\\s(]*${REDUCED}(?:gesetzl(?:\\.|iche[rn]?)\\s*)?${VAT}`;
const TAX_RATE = new RegExp(`${RATE_AFTER}|${RATE_BEFORE}`, "giu");
/** Der höchste Satz in der EU (Ungarn); mehr ist eine Zahlungsbedingung ("zzgl. MwSt. 50 % im Voraus"). */
const HIGHEST_RATE = 2700;
/**
 * Ein Prozentzeichen, das zu keinem Nachlass gehört, auch nicht als Überschrift "Rabatt %". In "7 % Anzahlung
 * 50,00 €" ist unklar, wozu es gehört.
 */
const OTHER_PERCENT = `(?<!(?:rabatt|skonto|nachlass)\\s?)%${notVat("[%€]")}`;
/** Umsatzsteuer und nicht weit davon ein solches Prozentzeichen: ein Satz, lesbar oder nicht. */
const NAMED_RATE = new RegExp(`${VAT}[^%]{0,30}${OTHER_PERCENT}|${OTHER_PERCENT}[^%]{0,30}${VAT}`, "iu");

/**
 * Der Steuersatz, den das Dokument nennt: 19 %, wenn es keinen nennt; offen, wenn es mehrere sind oder er
 * sich nicht lesen lässt, damit keine Position still einen falschen bekommt.
 */
export const statedRate = (texts: string[]): BasisPoints | undefined => {
  const found = texts
    .flatMap((text) => [...text.matchAll(TAX_RATE)])
    .flatMap(([rates]) => rates.match(/\d+(?:[.,]\d+)?/g) ?? [])
    .map(parseRate)
    .filter((rate) => rate !== undefined && rate <= HIGHEST_RATE);
  const [rate, ...others] = new Set(found);
  if (rate === undefined) return texts.some((text) => NAMED_RATE.test(text)) ? undefined : 1900;
  return others.length === 0 ? rate : undefined;
};
