import { lineAmount, type PriceConflict, type UncheckedLine, type UnitCode, unitPriceOf } from "./draft";
import { parseExact, parseMoney, parseRate, soleNumber } from "./german";
import type { BasisPoints, Micros } from "./types";

/* Die Positionen aus der Tabelle eines Dokuments; den Rest der Rechnung liest from-document.ts. */

/** A template's placeholder ("[Nr.]") is no value. */
export const real = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed && !/^\[.*\]$/.test(trimmed) ? trimmed : undefined;
};

const UNIT_WORDS: Array<[RegExp, UnitCode]> = [
  [/\b(?:std\.?|stunden?|h)\b/i, "HUR"],
  [/\b(?:tage?|pt|personentage?)\b/i, "DAY"],
  [/\b(?:monate?|mon\.?)\b/i, "MON"],
  [/\b(?:stück|stk\.?)\b/i, "H87"],
  [/\b(?:pauschal|pauschale|psch\.?)\b/i, "LS"],
  [/\bkg\b/i, "KGM"],
  [/\bm\b/i, "MTR"],
];

const unitOf = (text: string): UnitCode => UNIT_WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? "C62";

/** The columns of a table of invoice lines; the quantity's header may name the unit ("Stunden"). */
type Columns = {
  description: number;
  quantity: number;
  price: number;
  /** Der Gesamtbetrag netto; -1, wenn nur die Steuer oder ein Bruttobetrag dasteht. */
  total: number;
  /** Alle Spalten mit Beträgen einer Zeile, auch die mit der Steuer und dem Bruttobetrag. */
  amounts: number[];
  rate: number;
  quantityLabel: string;
  rateLabel: string;
};

/** "Stundensatz" is a price, "USt-Satz" or "Steuersatz" the VAT rate. */
const TAX_RATE_COLUMN = /ust|mwst|steuer/i;
/** "USt %" oder "USt-Satz"; unter "USt 19 %" stehen dagegen Beträge. */
const isRateLabel = (label: string): boolean => /%|satz/i.test(label) && !/\d/.test(label);

/** "Brutto", "Gesamt inkl. MwSt.", "USt-Betrag" und "Rabattbetrag" sind kein Nettobetrag, "Betrag ohne USt" ist einer. */
const isNetLabel = (label: string): boolean =>
  !/brutto|inkl(?!.*rabatt)|^(?:gesamt)?(?:rabatt|nachlass|skonto)/i.test(label) &&
  (!TAX_RATE_COLUMN.test(label) || /netto|ohne|zzgl|exkl/i.test(label));

/** Which columns of a table's header hold what, for a table of invoice lines. */
export const columnsOf = (header: string[]): Columns | undefined => {
  const find = (pattern: RegExp) => header.findIndex((cell) => pattern.test(cell));
  const description = find(/beschreibung|leistung|bezeichnung|artikel|tätigkeit|text/i);
  const price = header.findIndex(
    (cell) => /preis/i.test(cell) || (/satz/i.test(cell) && !TAX_RATE_COLUMN.test(cell)),
  );
  // The price column first: "Stundensatz" names hours too, but is the price of one.
  const quantity = header.findIndex(
    (cell, index) => index !== price && /menge|anzahl|stunden|std\.?|stk/i.test(cell),
  );
  const amounts = header.flatMap((cell, index) =>
    ![description, price, quantity].includes(index) &&
    /gesamt|betrag|summe|netto(?!\s?gewicht)|brutto(?!\s?gewicht)/i.test(cell)
      ? [index]
      : [],
  );
  if (description < 0 || (price < 0 && amounts.length === 0)) return undefined;
  const label = (at: number) => header[at] ?? "";
  const nets = amounts.filter((index) => isNetLabel(label(index)));
  // Neben "Netto" ist "Gesamt" meist der Bruttobetrag.
  const total = nets.findLast((index) => /netto/i.test(label(index))) ?? nets.at(-1) ?? -1;
  const others = [description, quantity, price, total];
  const taxColumns = header.flatMap((cell, index) =>
    !others.includes(index) && TAX_RATE_COLUMN.test(cell) ? [index] : [],
  );
  const rate = taxColumns.find((index) => isRateLabel(header[index] ?? "")) ?? taxColumns[0] ?? -1;
  return {
    description,
    quantity,
    price,
    total,
    amounts,
    rate,
    quantityLabel: label(quantity),
    rateLabel: label(rate),
  };
};

/** The words a sum's label is made of: "Summe", "Netto", "USt", "Betrag", … */
const SUM_WORD =
  "(?:zwischen|end|gesamt)?summe|gesamt(?:betrag)?|(?:netto|brutto)(?:betrag)?|übertrag|rechnungsbetrag|umsatzsteuer|ust|mwst|mehrwertsteuer";

/**
 * A sum's label ("Summe netto", "Zwischensumme", "Netto-Summe", "USt-Betrag", "zzgl. USt 19 %") as
 * words of its own: not "Gesamtpaket", nor "USt-Voranmeldung", a line a tax adviser bills.
 */
const SUM_LABEL = new RegExp(
  `^(?:zzgl\\.?\\s+)?(?:${SUM_WORD})(?:-(?:${SUM_WORD}|betrag))*(?![\\p{L}\\d-])`,
  "iu",
);

/** A row of sums inside the table of lines: a sum's label and no quantity. */
const isSumRow = (row: string[], columns: Columns): boolean =>
  row.some((cell) => SUM_LABEL.test(cell.trim())) &&
  (columns.quantity < 0 || (row[columns.quantity] ?? "").trim() === "");

/** Ohne Angabe und bei einer Pauschale ist es eine Einheit; was sich nicht lesen lässt, bleibt offen. */
const quantityOf = (text: string): Micros | undefined => {
  const stated = real(text);
  const isOne = !stated || (!/\d/.test(stated) && unitOf(stated) === "LS");
  return isOne ? 1_000_000 : soleNumber(stated, parseExact);
};

/**
 * Der Einzelpreis; fehlt er oder lässt er sich nicht lesen, der aus dem Gesamtbetrag, wenn er ihn auf den Cent
 * wieder ergibt. Hat er nur zu viele Nachkommastellen, bleibt er offen: Der errechnete wäre gerundet.
 */
const priceOf = (price: string, total: string, quantity: Micros | undefined): Micros | undefined => {
  const stated = soleNumber(price, parseExact);
  const isTooExact = stated === undefined && soleNumber(price, parseMoney) !== undefined;
  if (stated !== undefined || isTooExact) return stated;
  const amount = soleNumber(total, parseMoney);
  if (amount === undefined || !quantity) return undefined;
  const found = unitPriceOf(amount, quantity);
  return lineAmount(quantity, found) === amount ? found : undefined;
};

/** Der Widerspruch, wenn Menge × Einzelpreis auf den Cent etwas anderes ergibt als der Gesamtbetrag der Zeile. */
const conflictOf = (
  quantity: Micros | undefined,
  unitPrice: Micros | undefined,
  text: string,
): PriceConflict | undefined => {
  const total = soleNumber(text, parseMoney);
  if (quantity === undefined || unitPrice === undefined || total === undefined) return undefined;
  const computed = lineAmount(quantity, unitPrice);
  return computed === total ? undefined : { unitPrice, computed, total };
};

/** Der Satz aus der Spalte dafür; steht dort ein Betrag, gilt der des Dokuments. */
const rateOf = (row: string[], { rate, rateLabel }: Columns, documentRate: BasisPoints | undefined) => {
  const stated = real(row[rate]);
  const isRate = stated?.includes("%") || (isRateLabel(rateLabel) && !stated?.includes("€"));
  return stated && isRate ? soleNumber(stated, parseRate) : documentRate;
};

export const linesFromTable = (
  rows: string[][],
  columns: Columns,
  taxRate: BasisPoints | undefined,
): UncheckedLine[] =>
  rows.flatMap((row) => {
    if (isSumRow(row, columns)) return [];
    const description = real(row[columns.description]);
    const quantityText = columns.quantity >= 0 ? (row[columns.quantity] ?? "") : "";
    const quantity = quantityOf(quantityText);
    const totalText = row[columns.total] ?? "";
    const unitPrice = priceOf(row[columns.price] ?? "", totalText, quantity);
    // Welche der Zahlen stimmt, weiß das Programm nicht ("je Hundert", ein Rabatt): Der Preis bleibt offen.
    const conflict = conflictOf(quantity, unitPrice, totalText);
    // Ein Betrag, der sich nicht lesen lässt, ist trotzdem eine Position; ohne sie fehlte er still.
    const hasAmount = [columns.price, ...columns.amounts].some((at) => /\d/.test(row[at] ?? ""));
    if (!description && !hasAmount) return [];
    return [
      {
        description: description ?? "",
        quantity,
        unit: unitOf(`${quantityText} ${columns.quantityLabel}`),
        unitPrice: conflict ? undefined : unitPrice,
        conflict,
        taxRate: rateOf(row, columns, taxRate),
      },
    ];
  });
