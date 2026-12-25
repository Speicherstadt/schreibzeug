import { lineAmount, type OpenPrice, type UncheckedLine, type UnitCode, unitPriceOf } from "./draft";
import { parseExact, parseMoney, parseRate, soleNumber } from "./german";
import { isRateLabel } from "./stated-rate";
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
  /** Die letzte Spalte neben "Netto", die auch netto sein kann: "Gesamt". */
  otherTotal: number;
  /** Woran eine Zeile ohne Beschreibung als Position zu erkennen ist: Preis und Gesamtbetrag, sonst jeder Betrag. */
  amounts: number[];
  rate: number;
  /** Die Überschrift, unter der der Preis steht: die des Einzelpreises, sonst die des Betrags. */
  priceLabel: string;
  /** Der Bruttobetrag der Zeile: Ergibt ihn Menge × Preis, enthält der Preis Umsatzsteuer. */
  gross: number;
  /** Der Preis enthält Umsatzsteuer; in der E-Rechnung ist er immer ohne (XRechnung 3.0.2, BT-146). */
  isGross: boolean;
  quantityLabel: string;
  rateLabel: string;
};

/** "Stundensatz" is a price, "USt-Satz" or "Steuersatz" the VAT rate. */
const TAX_LABEL =
  /(?<!\p{L})(?:ust|mwst|m\.w\.st|mw\.st|u\.\s?st(?!\p{L})|vat(?!\p{L})|(?:umsatz|mehrwert)st(?!\p{L}))|steuer(?!frei)/iu;
/** "zzgl. USt-Betrag" ist die Steuer selbst, "Betrag zzgl. USt" der Betrag ohne sie. */
const TAX_AMOUNT = new RegExp(`(?:${TAX_LABEL.source})\\P{L}{0,3}betrag`, "iu");
/** Mit diesem Wort beginnt eine Spalte mit dem Steuersatz: nicht "Baustelle", "Muster" oder "Zusatzsteuer". */
const TAX_WORD = /(?<!\p{L})(?:ust|mwst|m\.w\.st|(?:umsatz|mehrwert)?steuer(?!frei))/iu;

/** "Einzelpreis", "Stundensatz", "Einzel netto" oder "Netto/Stk", aber nicht "Gesamtpreis" oder "Preisnachlass". */
const isPriceLabel = (label: string): boolean =>
  !/gesamt|summe|gewicht|gruppe|preisnachlass|^(?:rabatt|nachlass|skonto)/i.test(label) &&
  (/preis|einzel|netto\s*(?:\/|je|pro)\s*\p{L}/iu.test(label) ||
    (/satz/i.test(label) && !TAX_LABEL.test(label)));

/** "Gesamt", "Netto", "USt-Betrag" oder "Brutto", aber weder "Gesamtgewicht" noch "Gesamtstunden". */
const isAmountLabel = (label: string): boolean =>
  /gesamt|betrag|summe|netto|brutto/i.test(label) && !/gewicht|stunden|(?<!\p{L})kg(?!\p{L})/iu.test(label);

/** "Brutto" oder "Gesamt inkl. MwSt."; "Betrag ohne USt" und "zzgl. USt" sind netto, "USt-Betrag" keins von beiden. */
const isGrossLabel = (label: string): boolean =>
  /brutto|inkl\.?\s*$/i.test(label) ||
  (/inkl|incl|einschl|(?<!\p{L})mit(?!\p{L})/iu.test(label) &&
    (TAX_LABEL.test(label) || /\d\s*%/.test(label)));

/**
 * Der Gesamtbetrag einer Position ist ohne Umsatzsteuer und nach Nachlässen (XRechnung 3.0.2, BT-131):
 * nicht "Brutto", "USt-Betrag" oder "Rabattbetrag", aber "Betrag ohne USt" und "Betrag nach Rabatt".
 */
const isNetLabel = (label: string): boolean =>
  !isGrossLabel(label) &&
  !/^(?:gesamt)?(?:rabatt|nachlass|skonto)/i.test(label) &&
  (!TAX_LABEL.test(label) ||
    /netto|ohne|(?<!\p{L})o\.|e[xk][ck]l/iu.test(label) ||
    (/zzgl/i.test(label) && !TAX_AMOUNT.test(label)));

/** Satzenden und Zellen; der Punkt einer Abkürzung wie "inkl." trennt nicht, auch nicht der in "MwSt. enthalten". */
const SENTENCE_END =
  /[;·]|(?<!\b(?:[Ii]n[kc]l|[Ee]inschl|[Gg]esetzl|[Gg]es|[Zz]zgl|[Ee]x[kc]l|[Mm]\.[Ww]))\.\s(?!\p{Ll})/u;
const VAT = "(?<!\\p{L})(?:umsatzsteuer|mehrwertsteuer|ust|mwst|m\\.w\\.st|vat)(?!-?\\s?id)";
const VAT_WORD = new RegExp(VAT, "iu");
const INCLUDED = new RegExp(
  `inkl|incl|einschl|enthalten|enthält|beinhalte|(?<!\\p{L})mit\\s+(?:der\\s+)?(?:gesetzl\\S*\\s+)?(?:\\d+\\s*%\\s+)?${VAT}`,
  "iu",
);
/** Dieser Satzteil meint die Summe oder andere Kunden, oder er sagt, dass die Steuer noch dazukommt. */
const NOT_THE_PRICES =
  /zzgl|zuzüglich|ohne|e[xk][ck]l|nicht|kein|gesamt|betrag|summe|total|zahlbar|verbraucher/i;

/** "Preise inkl. MwSt. zzgl. Versand" sind brutto; bei "zzgl. Versand und MwSt." kommt die Steuer noch dazu. */
const PLUS_SHIPPING = new RegExp(
  `(?:zzgl\\.?|zuzüglich)\\s+(?:versand|liefer|porto|fracht|verpackung|transport)(?!.{0,80}${VAT})`,
  "giu",
);

/** "Alle Preise inkl. MwSt.", aber weder "Preise netto, Rechnungsbetrag inkl. MwSt." noch "Preise inkl. Versand". */
const saysGrossPrices = (text: string): boolean =>
  text.split(SENTENCE_END).some((sentence) => {
    if (
      !/(?:preise|beträge)n?(?!\p{L})|(?<!\p{L})im\s+preis(?!\p{L})/iu.test(sentence) ||
      /netto/i.test(sentence)
    )
      return false;
    return sentence
      .split(",")
      .some(
        (part) =>
          !NOT_THE_PRICES.test(part.replace(PLUS_SHIPPING, "")) &&
          (/preise.{0,60}brutto|(?:sind|als)\s+bruttopreise/i.test(part) ||
            (INCLUDED.test(part) && VAT_WORD.test(part))),
      );
  });

/** Ob der Preis Umsatzsteuer enthält: nach seiner Überschrift, sonst nach einem Satz im Dokument. */
export const isGrossPrice = ({ priceLabel }: Columns, texts: string[]): boolean =>
  isGrossLabel(priceLabel) || (!/netto|ohne|zzgl|exkl/i.test(priceLabel) && texts.some(saysGrossPrices));

/** Which columns of a table's header hold what, for a table of invoice lines. */
export const columnsOf = (header: string[]): Columns | undefined => {
  const find = (pattern: RegExp) => header.findIndex((cell) => pattern.test(cell));
  const description = find(/beschreibung|leistung|bezeichnung|artikel|tätigkeit|text/i);
  const prices = header.flatMap((cell, index) =>
    index !== description && isPriceLabel(cell) ? [index] : [],
  );
  const price = prices.find((index) => !isGrossLabel(header[index] ?? "")) ?? prices[0] ?? -1;
  // The price column first: "Stundensatz" names hours too, but is the price of one.
  const quantity = header.findIndex(
    (cell, index) => index !== price && /menge|anzahl|stunden|std\.?|stk/i.test(cell),
  );
  const amounts = header.flatMap((cell, index) =>
    ![description, price, quantity].includes(index) && isAmountLabel(cell) ? [index] : [],
  );
  if (description < 0 || (price < 0 && amounts.length === 0)) return undefined;
  const label = (at: number) => header[at] ?? "";
  const nets = amounts.filter((index) => isNetLabel(label(index)));
  // Neben "Netto" ist "Gesamt" meist der Bruttobetrag.
  const total = nets.findLast((index) => /netto/i.test(label(index))) ?? nets.at(-1) ?? -1;
  const others = [description, quantity, price, total];
  // Unter "Rabatt inkl. MwSt." und "Provision zzgl. USt" steht eine andere Prozentzahl.
  const taxColumns = header.flatMap((cell, index) =>
    !others.includes(index) &&
    TAX_WORD.test(cell) &&
    !isGrossLabel(cell) &&
    !/inkl|zzgl|rabatt|nachlass/i.test(cell)
      ? [index]
      : [],
  );
  const rate =
    taxColumns.find((index) => isRateLabel(label(index))) ??
    taxColumns.find((index) => !/betrag/i.test(label(index))) ??
    taxColumns[0] ??
    -1;
  return {
    description,
    quantity,
    price,
    total,
    otherTotal: nets.findLast((index) => index !== total) ?? -1,
    amounts: price < 0 && total < 0 ? amounts : [price, total],
    rate,
    priceLabel: label([price, total, ...amounts].find((index) => index >= 0) ?? -1),
    gross: amounts.findLast((index) => isGrossLabel(label(index))) ?? -1,
    isGross: false,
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

/** Ohne Einzelpreis: Ergibt Menge × "Netto" genau "Gesamt", ist "Netto" schon der Einzelpreis. */
const priceTextOf = (row: string[], columns: Columns, quantity: Micros | undefined): string => {
  const net = row[columns.total] ?? "";
  if (columns.price >= 0 || quantity === undefined) return row[columns.price] ?? "";
  const price = soleNumber(net, parseExact);
  const total = soleNumber(row[columns.otherTotal] ?? "", parseMoney);
  return price !== undefined && lineAmount(quantity, price) === total ? net : "";
};

/** Der Widerspruch, wenn Menge × Einzelpreis auf den Cent etwas anderes ergibt als der Gesamtbetrag der Zeile. */
const conflictOf = (
  quantity: Micros | undefined,
  unitPrice: Micros | undefined,
  text: string,
): OpenPrice | undefined => {
  const total = soleNumber(text, parseMoney);
  if (quantity === undefined || unitPrice === undefined || total === undefined) return undefined;
  return lineAmount(quantity, unitPrice) === total
    ? undefined
    : { reason: "conflict", quantity, unitPrice, total };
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
    const priceText = priceTextOf(row, columns, quantity);
    const totalText = row[columns.price < 0 && priceText ? columns.otherTotal : columns.total] ?? "";
    const unitPrice = priceOf(priceText, totalText, quantity);
    // Welche der Zahlen stimmt, weiß das Programm nicht ("je Hundert", ein Rabatt): Der Preis bleibt offen.
    // Ein Betrag, der sich nicht lesen lässt, ist trotzdem eine Position; ohne sie fehlte er still.
    const hasAmount = columns.amounts.some((at) => /\d/.test(row[at] ?? ""));
    const lineRate = rateOf(row, columns, taxRate);
    // Netto wäre ein Bruttopreis nur gerundet; wer die Rechnung schreibt, kennt den genauen.
    const givesGross =
      quantity !== undefined &&
      unitPrice !== undefined &&
      lineAmount(quantity, unitPrice) === soleNumber(row[columns.gross] ?? "", parseMoney);
    const isGross = (columns.isGross || givesGross) && hasAmount && unitPrice !== 0 && lineRate !== 0;
    const openPrice: OpenPrice | undefined = isGross
      ? { reason: "gross", unitPrice: soleNumber(priceText, parseExact) }
      : conflictOf(quantity, unitPrice, totalText);
    if (!description && !hasAmount) return [];
    return [
      {
        description: description ?? "",
        quantity,
        unit: unitOf(`${quantityText} ${columns.quantityLabel}`),
        unitPrice: openPrice ? undefined : unitPrice,
        openPrice,
        taxRate: lineRate,
      },
    ];
  });
