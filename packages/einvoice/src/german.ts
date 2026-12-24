import type { Cents, Micros } from "./types";

/*
 * Numbers, amounts and dates as Germans write them on invoices: "1.234,56 €", "2,5", "23.10.2026",
 * "23. Oktober 2026". Each parser gives undefined for text it cannot read.
 */

const NUMBER = /-?\d[\d.,\s]*/;

/** "1.234,5" or "1234.50" → 1234.5 as a decimal string "1234.5"; the last , or . is the decimal mark. */
const decimalText = (text: string): string | undefined => {
  const match = NUMBER.exec(text.replace(/ /g, " "));
  if (!match) return undefined;
  const raw = match[0].replace(/\s/g, "").replace(/[.,]$/, "");
  const negative = raw.startsWith("-");
  const digits = negative ? raw.slice(1) : raw;
  const lastComma = digits.lastIndexOf(",");
  const lastDot = digits.lastIndexOf(".");
  const mark = Math.max(lastComma, lastDot);
  // "1.234" is a thousand in German; a dot followed by exactly three digits and no comma is a separator,
  // except after a leading 0 ("0.250").
  const isThousands = lastComma < 0 && lastDot >= 0 && /^[1-9]\d{0,2}(\.\d{3})+$/.test(digits);
  const [whole, fraction] =
    mark < 0 || isThousands
      ? [digits.replace(/[.,]/g, ""), ""]
      : [digits.slice(0, mark).replace(/[.,]/g, ""), digits.slice(mark + 1)];
  if (!/^\d+$/.test(whole || "0") || !/^\d*$/.test(fraction)) return undefined;
  return `${negative ? "-" : ""}${whole || "0"}${fraction ? `.${fraction}` : ""}`;
};

/** A decimal string as an integer in 10^-scale, rounded half away from zero. */
const scaled = (decimal: string, scale: number): number => {
  const negative = decimal.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? decimal.slice(1) : decimal).split(".");
  const kept = fraction.slice(0, scale).padEnd(scale, "0");
  const roundUp = (fraction[scale] ?? "0") >= "5" ? 1 : 0;
  const value = Number(`${whole}${kept}`) + roundUp;
  return negative ? -value : value;
};

/** "1.234,56 €" → 123456. */
export const parseMoney = (text: string): Cents | undefined => {
  const decimal = decimalText(text);
  return decimal === undefined ? undefined : scaled(decimal, 2);
};

/** "0,125 €" → 125000, ungerundet; was mehr als sechs Nachkommastellen hat, ist nicht zu lesen. */
export const parseExact = (text: string): Micros | undefined => {
  const decimal = decimalText(text);
  if (decimal === undefined || /\.\d{6}\d*[1-9]/.test(decimal)) return undefined;
  const micros = scaled(decimal, 6);
  return Number.isSafeInteger(micros) ? micros : undefined;
};

/** "19 %" or "7,5" → 1900, 750. */
export const parseRate = (text: string): number | undefined => {
  const decimal = decimalText(text);
  return decimal === undefined ? undefined : scaled(decimal, 2);
};

/** Eine Zahl, deren Trenner passen: Tausender zu dritt, alle gleich, höchstens ein Dezimalzeichen. */
const WELL_FORMED =
  /^-?(?:\d+(?:[.,]\d*)?|[1-9]\d{0,2}(?:(?:\.\d{3})+(?:,\d*|\.)?|(?:,\d{3})+\.\d*|(?:[ \u00a0\u2009\u202f]\d{3})+(?:[.,]\d*)?))$/;

/** Bindestrich, geschützter Bindestrich, Gedankenstriche, Minuszeichen: alles, was ein Minus sein kann. */
const DASH = "[-\u2010-\u2015\u2212]";
/** Ein Minus vor der Zahl, auch als "./." oder "abzgl.": Aus einem Rabatt darf kein Aufschlag werden. */
const MINUS_BEFORE = new RegExp(`${DASH}|\\./\\.|⁒|(?<!\\p{L})(?:abzgl|abzüglich|minus)(?!\\p{L})`, "iu");
const DASH_AROUND = new RegExp(`^${DASH}|${DASH}\\s*$`);
/** Die Striche in "50,- €" stehen für null Cent. */
const NO_CENTS = new RegExp(`^${DASH}+`);

/** Cent, tausend, Millionen und fremde Währungen: Die Zahl davor sind nicht so viele Euro. */
const NOT_EUROS =
  /[$£¥¢]|(?<!\p{L})(?:ct|cents?|tsd|mio|mrd|[tk](?:€|eur)|usd|chf|gbp|pln|czk|dkk|nok)(?!\p{L})/iu;
/** Nur groß geschrieben: "Sek." sind Sekunden. */
const KRONOR = /(?<!\p{L})SEK(?!\p{L})/u;

/**
 * Liest Text, der nur eine Zahl meint ("1.234,50 €", "19 %", "50,- €", "12,50 €/m2"), mit einem der Parser oben.
 * Die nehmen die erste Zahl, die sie finden. Offen bleibt, was eine andere meinen kann: eine zweite Zahl ("1o0",
 * "1'234.50"), Trenner, die nicht passen ("1,234,567", zwei Absätze), ein Komma davor (",50"), ein Minus, das nicht
 * an der Zahl steht ("- 5", "50,00 €-"), ein Bruch, eine andere Einheit als Euro, Prozent außer beim Steuersatz
 * oder mehr Stellen, als sich rechnen lassen.
 */
export const soleNumber = (text: string, parse: (text: string) => number | undefined): number | undefined => {
  const plain = text.replace(/(?<![a-z])([kcdm]?m)[23]\b/g, "$1");
  const [before = "", after = "", ...more] = plain.split(NUMBER);
  const found = NUMBER.exec(plain)?.[0].trimEnd() ?? "";
  const rest = /[.,]$/.test(found) ? after.replace(NO_CENTS, "") : after;
  const isUnclear =
    more.length > 0 ||
    !WELL_FORMED.test(found) ||
    NOT_EUROS.test(plain) ||
    KRONOR.test(plain) ||
    (parse !== parseRate && plain.includes("%")) ||
    MINUS_BEFORE.test(before) ||
    /[.,]$/.test(before) ||
    /[¼-¾⅐-⅞]/.test(after) ||
    DASH_AROUND.test(rest);
  const value = isUnclear ? undefined : parse(plain);
  return Number.isSafeInteger(value) ? value : undefined;
};

const MONTHS = [
  "januar",
  "februar",
  "märz",
  "april",
  "mai",
  "juni",
  "juli",
  "august",
  "september",
  "oktober",
  "november",
  "dezember",
];

/** A date in the text: "23.10.2026", "23.10.26", "2026-10-23" or "23. Oktober 2026". */
export const DATE_PATTERN =
  /(\d{4}-\d{2}-\d{2}|\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})(?!\d)|\d{1,2}\.\s?(?:januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+\d{4})/i;

/** "23.10.2026" → "2026-10-23"; undefined for what is no date. */
export const parseDate = (text: string): string | undefined => {
  const found = DATE_PATTERN.exec(text)?.[1];
  if (!found) return undefined;
  let year: number;
  let month: number;
  let day: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(found);
  const numeric = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2,4})$/.exec(found);
  const named = /^(\d{1,2})\.\s?(\S+)\s+(\d{4})$/.exec(found);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (numeric) {
    const short = Number(numeric[3]);
    [day, month, year] = [
      Number(numeric[1]),
      Number(numeric[2]),
      numeric[3]?.length === 2 ? 2000 + short : short,
    ];
  } else if (named) {
    const name = named[2]?.toLowerCase().replace("maerz", "märz") ?? "";
    [day, month, year] = [Number(named[1]), MONTHS.indexOf(name) + 1, Number(named[3])];
  } else return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return undefined;
  return date.toISOString().slice(0, 10);
};

/** The ISO date some days after another. */
export const addDays = (iso: string, days: number): string => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
