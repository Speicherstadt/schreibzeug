import { type DraftProblem, euros, plainNumber, type UnitCode } from "@schreibzeug/einvoice/draft";
import { m } from "../paraglide/messages";

/** Die Einheiten in der Sprache der Oberfläche; eine neue im Paket ist hier ein Typfehler, bis sie einen Namen hat. */
export const UNIT_NAMES: Record<UnitCode, () => string> = {
  H87: () => m.e_invoice_unit_piece(),
  C62: () => m.e_invoice_unit_unit(),
  HUR: () => m.e_invoice_unit_hour(),
  DAY: () => m.e_invoice_unit_day(),
  MON: () => m.e_invoice_unit_month(),
  LS: () => m.e_invoice_unit_lump_sum(),
  KGM: () => m.e_invoice_unit_kilogram(),
  MTR: () => m.e_invoice_unit_meter(),
};

/** Die Werte einer Meldung; welche es gibt, sagt ihr Code. */
type Said<Code extends DraftProblem["code"]> = Extract<DraftProblem, { code: Code }>;

/** Jede Meldung aus `draftProblems` in der Sprache der Oberfläche; Zahlen stehen darin wie im ganzen Dialog deutsch. */
export const MESSAGES: { [Code in DraftProblem["code"]]: (said: Said<Code>) => string } = {
  number_missing: () => m.e_invoice_problem_number_missing(),
  issue_date_missing: () => m.e_invoice_problem_issue_date_missing(),
  due_date_invalid: () => m.e_invoice_problem_due_date_invalid(),
  due_date_missing: () => m.e_invoice_problem_due_date_missing(),
  service_invalid: () => m.e_invoice_problem_service_invalid(),
  service_reversed: () => m.e_invoice_problem_service_reversed(),
  currency_missing: () => m.e_invoice_problem_currency_missing(),
  seller_name_missing: () => m.e_invoice_problem_seller_name_missing(),
  seller_address_incomplete: () => m.e_invoice_problem_seller_address_incomplete(),
  seller_country_missing: () => m.e_invoice_problem_seller_country_missing(),
  seller_vat_id_without_country: () => m.e_invoice_problem_seller_vat_id_without_country(),
  seller_tax_id_missing: () => m.e_invoice_problem_seller_tax_id_missing(),
  seller_iban_invalid: () => m.e_invoice_problem_seller_iban_invalid(),
  buyer_name_missing: () => m.e_invoice_problem_buyer_name_missing(),
  buyer_address_incomplete: () => m.e_invoice_problem_buyer_address_incomplete(),
  buyer_country_missing: () => m.e_invoice_problem_buyer_country_missing(),
  buyer_vat_id_without_country: () => m.e_invoice_problem_buyer_vat_id_without_country(),
  no_lines: () => m.e_invoice_problem_no_lines(),
  total_negative: () => m.e_invoice_problem_total_negative(),
  line_description_missing: ({ position }) => m.e_invoice_problem_line_description_missing({ position }),
  line_quantity_missing: ({ position }) => m.e_invoice_problem_line_quantity_missing({ position }),
  line_quantity_unreadable: ({ position }) => m.e_invoice_problem_line_quantity_unreadable({ position }),
  line_price_unreadable: ({ position }) => m.e_invoice_problem_line_price_unreadable({ position }),
  line_price_only_gross: ({ position }) => m.e_invoice_problem_line_price_only_gross({ position }),
  line_price_negative: ({ position }) => m.e_invoice_problem_line_price_negative({ position }),
  line_tax_rate_invalid: ({ position }) => m.e_invoice_problem_line_tax_rate_invalid({ position }),
  line_price_gross: ({ position, unitPrice }) =>
    m.e_invoice_problem_line_price_gross({ position, price: euros(unitPrice / 1e6, 6) }),
  line_price_conflict: ({ position, unitPrice, quantity, total, computed }) =>
    m.e_invoice_problem_line_price_conflict({
      position,
      price: euros(unitPrice / 1e6, 6),
      quantity: plainNumber(quantity),
      total: euros(total / 100),
      computed: euros(computed / 100),
    }),
};

export const sayProblem = <Code extends DraftProblem["code"]>(problem: Said<Code>): string =>
  (MESSAGES[problem.code as Code] as (said: Said<Code>) => string)(problem);
