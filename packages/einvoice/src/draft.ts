import { parseDate } from "./german";
import { germanText, type ProblemSaid } from "./problem-text";
import type { BasisPoints, Cents, Micros } from "./types";
import { compact, xmlText } from "./xml-text";

export { euros, type ProblemSaid, plainNumber } from "./problem-text";

/*
 * An invoice to write as an e-invoice: what the person states, from which the amounts follow.
 * The rules cited are EN 16931-1 business rules (BR-…), as the CEN validation artefacts check them.
 */

/** Regular VAT (S, or Z at 0 %), or a small business under § 19 UStG that shows no VAT (E). */
export type TaxMode = "regular" | "small-business";

/** The reason BR-E-10 asks for when the VAT category is "exempt" (E). */
export const SMALL_BUSINESS_NOTE = "Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG";

/**
 * UN/ECE Recommendation 20 units, the ones invoices for services and goods mostly use, with their German names for the
 * agent tools. The app has its own (apps/web e-invoice-words.ts).
 */
export const UNITS = {
  H87: "Stück",
  C62: "Einheit",
  HUR: "Stunde",
  DAY: "Tag",
  MON: "Monat",
  LS: "Pauschale",
  KGM: "Kilogramm",
  MTR: "Meter",
} as const;
export type UnitCode = keyof typeof UNITS;

export type DraftLine = {
  description: string;
  quantity: Micros;
  unit: UnitCode;
  /** Net price of one unit. */
  unitPrice: Micros;
  taxRate: BasisPoints;
};

export type DraftParty = {
  name: string;
  street: string;
  postcode: string;
  city: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  vatId?: string | undefined;
  email?: string | undefined;
};

export type DraftSeller = DraftParty & {
  /** Steuernummer: needed where there is no VAT ID (BR-CO-26). */
  taxNumber?: string | undefined;
  iban?: string | undefined;
  bic?: string | undefined;
};

export type InvoiceDraft = {
  number: string;
  /** ISO dates, YYYY-MM-DD. */
  issueDate: string;
  dueDate?: string | undefined;
  serviceFrom?: string | undefined;
  serviceTo?: string | undefined;
  currency: string;
  seller: DraftSeller;
  buyer: DraftParty;
  /** Leitweg-ID or the buyer's order reference (BT-10). */
  buyerReference?: string | undefined;
  lines: DraftLine[];
  taxMode: TaxMode;
  paymentReference?: string | undefined;
  note?: string | undefined;
};

/** Eine Position, wie jemand sie ausfüllt: Was fehlt oder sich nicht lesen lässt, ist keine 0, sondern offen. */
export type UncheckedLine = Omit<DraftLine, "quantity" | "unitPrice" | "taxRate"> & {
  quantity: Micros | undefined;
  unitPrice: Micros | undefined;
  taxRate: BasisPoints | undefined;
  /** Warum der Preis offen ist, obwohl das Dokument einen nennt. */
  openPrice?: OpenPrice | undefined;
};

/**
 * Was in der Zeile des Dokuments steht: Menge × Einzelpreis ergeben nicht den Gesamtbetrag (`conflict`), oder der
 * Preis enthält Umsatzsteuer (`gross`).
 */
export type OpenPrice =
  | { reason: "conflict"; quantity: Micros; unitPrice: Micros; total: Cents }
  | { reason: "gross"; unitPrice: Micros | undefined };

/** Der Entwurf vor der Prüfung (`draftProblems`); geschrieben wird nur einer, dessen Zahlen alle da sind. */
export type UncheckedDraft = Omit<InvoiceDraft, "lines"> & { lines: UncheckedLine[] };

/** Ob jede Position Menge, Preis und Steuersatz hat, der Entwurf sich also rechnen und schreiben lässt. */
export const hasAllNumbers = (draft: UncheckedDraft): draft is InvoiceDraft =>
  draft.lines.every(
    ({ quantity, unitPrice, taxRate }) =>
      quantity !== undefined && unitPrice !== undefined && taxRate !== undefined,
  );

/** Ganzzahlig geteilt, die Hälfte von null weg gerundet: Mit Gleitkomma läge 3 × 0,335 knapp neben 1,005. */
const divided = (dividend: bigint, divisor: bigint): number => {
  const isNegative = dividend < 0n !== divisor < 0n;
  const [top, bottom] = [dividend < 0n ? -dividend : dividend, divisor < 0n ? -divisor : divisor];
  const rounded = (top + bottom / 2n) / bottom;
  return Number(isNegative ? -rounded : rounded);
};

/** Der Einzelpreis zu einem Betrag, auf sechs Nachkommastellen; `quantity` ist nicht 0. */
export const unitPriceOf = (total: Cents, quantity: Micros): Micros =>
  divided(BigInt(total) * 10_000_000_000n, BigInt(quantity));

/** Menge × Einzelpreis, erst hier auf Cent gerundet (BT-131, BR-DEC-23). */
export const lineAmount = (quantity: Micros, unitPrice: Micros): Cents =>
  divided(BigInt(quantity) * BigInt(unitPrice), 10_000_000_000n);

/** base × rate, the rate in hundredths of a percent, rounded half away from zero. */
const taxOf = (base: Cents, rate: BasisPoints): Cents => divided(BigInt(base) * BigInt(rate), 10_000n);

/** UNTDID 5305: E for § 19, else S, or Z for a line at 0 %. */
export const taxCategory = (mode: TaxMode, rate: BasisPoints): "S" | "Z" | "E" =>
  mode === "small-business" ? "E" : rate === 0 ? "Z" : "S";

export type TaxGroup = { category: "S" | "Z" | "E"; rate: BasisPoints; base: Cents; tax: Cents };

export type Totals = {
  lines: Cents[];
  taxes: TaxGroup[];
  net: Cents;
  tax: Cents;
  gross: Cents;
};

/** What the lines add up to: each line, the VAT per category and rate (BG-23), the sums. */
export const totalsOf = (draft: Pick<InvoiceDraft, "lines" | "taxMode">): Totals => {
  const lines = draft.lines.map((line) => lineAmount(line.quantity, line.unitPrice));
  const groups = new Map<string, TaxGroup>();
  draft.lines.forEach((line, index) => {
    const rate = draft.taxMode === "small-business" ? 0 : line.taxRate;
    const category = taxCategory(draft.taxMode, rate);
    const key = `${category}:${rate}`;
    const group = groups.get(key) ?? { category, rate, base: 0, tax: 0 };
    groups.set(key, { ...group, base: group.base + (lines[index] ?? 0) });
  });
  // The tax is computed once per group from its base (BR-CO-17), not summed from the lines.
  const taxes = [...groups.values()].map((group) => ({ ...group, tax: taxOf(group.base, group.rate) }));
  const net = lines.reduce((sum, amount) => sum + amount, 0);
  const tax = taxes.reduce((sum, group) => sum + group.tax, 0);
  return { lines, taxes, net, tax, gross: net + tax };
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A day of the calendar: Date.parse takes "2026-02-31" in Bun, parseDate checks day and month. */
const isDate = (value: string | undefined): value is string =>
  value !== undefined && ISO_DATE.test(value) && parseDate(value) === value;

/** ISO 13616: the check digits of an IBAN, mod 97. */
export const isIban = (value: string): boolean => {
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/.test(iban)) return false;
  const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (letter) =>
    String(letter.charCodeAt(0) - 55),
  );
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
};

/** Gefüllt, wie der Writer es sieht: ein Wert nur aus Zeichen, die XML 1.0 nicht kennt, fällt weg (BR-06). */
const filled = (value: string | undefined) => xmlText(value) !== "";

/**
 * BR-CO-09: Eine USt-IdNr. (BT-31, BT-48) beginnt mit dem Code ihres Landes nach ISO 3166-1 alpha-2,
 * für Griechenland EL; die Codeliste der Regel führt dazu „1A“. Geprüft wird die Form, wie der Writer
 * die Kennung schreibt; die Codeliste selbst und die Prüfziffer prüft der Validator.
 */
const hasCountryPrefix = (vatId: string | undefined) => /^(?:[A-Z]{2}|1A)/.test(compact(xmlText(vatId)));

type PartyField = "name" | "street" | "postcode" | "city" | "country" | "vatId";
type LineField = "description" | "quantity" | "unitPrice" | "taxRate";

/** Ein Feld des Entwurfs, wie ein Formular es zeigt; Positionen nach ihrem Platz, ab 0. */
export type DraftField =
  | "number"
  | "issueDate"
  | "dueDate"
  | "serviceFrom"
  | "serviceTo"
  | `seller.${PartyField | "taxNumber" | "iban"}`
  | `buyer.${PartyField}`
  | `lines.${number}.${LineField}`;

/** Was fehlt oder nicht stimmt, und an welchen Feldern es liegt; an keinem: am Ganzen. `text` sagt es auf Deutsch. */
export type DraftProblem = ProblemSaid & { text: string; fields: DraftField[] };

/** Die Meldung, wenn etwas nicht stimmt, sonst keine. */
const when = (wrong: boolean, said: ProblemSaid, ...fields: DraftField[]): DraftProblem[] =>
  wrong ? [{ ...said, text: germanText(said), fields }] : [];

const partyProblems = (party: DraftParty, at: "seller" | "buyer"): DraftProblem[] => {
  const address = (["street", "postcode", "city"] as const).filter((field) => !filled(party[field]));
  return [
    ...when(!filled(party.name), { code: `${at}_name_missing` }, `${at}.name`),
    ...when(
      address.length > 0,
      { code: `${at}_address_incomplete` },
      ...address.map((field) => `${at}.${field}` as const),
    ),
    ...when(!/^[A-Z]{2}$/.test(party.country), { code: `${at}_country_missing` }, `${at}.country`),
    ...when(
      filled(party.vatId) && !hasCountryPrefix(party.vatId),
      { code: `${at}_vat_id_without_country` },
      `${at}.vatId`,
    ),
  ];
};

const dateProblems = (draft: UncheckedDraft): DraftProblem[] => {
  const { issueDate, dueDate, serviceFrom, serviceTo } = draft;
  // Ein einzelner Tag steht in beiden; das Formular zeigt ihn nur als Anfang.
  const ends =
    serviceTo === serviceFrom ? (["serviceFrom"] as const) : (["serviceFrom", "serviceTo"] as const);
  const service = ends.filter((field) => draft[field] !== undefined && !isDate(draft[field]));
  return [
    ...when(!isDate(issueDate), { code: "issue_date_missing" }, "issueDate"),
    ...when(dueDate !== undefined && !isDate(dueDate), { code: "due_date_invalid" }, "dueDate"),
    ...when(dueDate === undefined, { code: "due_date_missing" }, "dueDate"),
    ...when(service.length > 0, { code: "service_invalid" }, ...service),
    ...when(
      Boolean(serviceFrom && serviceTo && serviceTo < serviceFrom),
      { code: "service_reversed" },
      "serviceTo",
    ),
  ];
};

/** Warum der Einzelpreis fehlt: Er passt nicht zum Gesamtbetrag, ist brutto oder nicht zu lesen. */
const openPriceSaid = (open: OpenPrice | undefined, position: number): ProblemSaid => {
  if (!open) return { code: "line_price_unreadable", position };
  const { unitPrice } = open;
  if (open.reason === "gross")
    return unitPrice === undefined
      ? { code: "line_price_only_gross", position }
      : { code: "line_price_gross", position, unitPrice };
  const { quantity, total } = open;
  const computed = lineAmount(quantity, open.unitPrice);
  return { code: "line_price_conflict", position, unitPrice: open.unitPrice, quantity, total, computed };
};

const lineProblems = (line: UncheckedLine, index: number): DraftProblem[] => {
  const { quantity, unitPrice, taxRate, openPrice } = line;
  const position = index + 1;
  return [
    ...when(
      !filled(line.description),
      { code: "line_description_missing", position },
      `lines.${index}.description`,
    ),
    ...when(quantity === 0, { code: "line_quantity_missing", position }, `lines.${index}.quantity`),
    ...when(
      quantity === undefined,
      { code: "line_quantity_unreadable", position },
      `lines.${index}.quantity`,
    ),
    ...when(unitPrice === undefined, openPriceSaid(openPrice, position), `lines.${index}.unitPrice`),
    // BR-27: the item net price (BT-146) is never negative; a discount is an allowance (BG-27).
    ...when(
      unitPrice !== undefined && unitPrice < 0,
      { code: "line_price_negative", position },
      `lines.${index}.unitPrice`,
    ),
    ...when(
      taxRate === undefined || taxRate < 0 || taxRate > 10_000,
      { code: "line_tax_rate_invalid", position },
      `lines.${index}.taxRate`,
    ),
  ];
};

/**
 * What keeps the draft from being a valid EN 16931 invoice, with the fields it is about; empty when
 * nothing does. Checked here rather than by the validator, so the dialog can say it before anything
 * is made.
 */
export const draftProblems = (draft: UncheckedDraft): DraftProblem[] => [
  ...when(!filled(draft.number), { code: "number_missing" }, "number"),
  ...dateProblems(draft),
  ...when(!/^[A-Z]{3}$/.test(draft.currency), { code: "currency_missing" }),
  ...partyProblems(draft.seller, "seller"),
  ...when(
    !filled(draft.seller.vatId) && !filled(draft.seller.taxNumber),
    { code: "seller_tax_id_missing" },
    "seller.vatId",
    "seller.taxNumber",
  ),
  ...when(
    draft.seller.iban !== undefined && !isIban(draft.seller.iban),
    { code: "seller_iban_invalid" },
    "seller.iban",
  ),
  ...partyProblems(draft.buyer, "buyer"),
  ...when(draft.lines.length === 0, { code: "no_lines" }),
  ...draft.lines.flatMap(lineProblems),
  ...when(hasAllNumbers(draft) && totalsOf(draft).gross < 0, { code: "total_negative" }),
];
