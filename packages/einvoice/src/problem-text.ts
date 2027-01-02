import type { Cents, Micros } from "./types";

/*
 * Was an einem Entwurf nicht stimmt (draft.ts draftProblems): ein Code mit den Werten, die in die Meldung gehören, und
 * die Meldung auf Deutsch, für /mcp. Die App sagt jeden Code in ihrer Sprache (apps/web e-invoice-words.ts).
 */

type PartyProblem = "name_missing" | "address_incomplete" | "country_missing" | "vat_id_without_country";

type PlainProblem =
  | "number_missing"
  | "issue_date_missing"
  | "due_date_invalid"
  | "due_date_missing"
  | "service_invalid"
  | "service_reversed"
  | "currency_missing"
  | `${"seller" | "buyer"}_${PartyProblem}`
  | "seller_tax_id_missing"
  | "seller_iban_invalid"
  | "no_lines"
  | "total_negative";

type LineProblem =
  | "line_description_missing"
  | "line_quantity_missing"
  | "line_quantity_unreadable"
  | "line_price_unreadable"
  | "line_price_only_gross"
  | "line_price_negative"
  | "line_tax_rate_invalid";

/** `position` zählt ab 1, wie der Dialog die Positionen nennt. */
export type ProblemSaid =
  | { code: PlainProblem }
  | { code: LineProblem; position: number }
  | { code: "line_price_gross"; position: number; unitPrice: Micros }
  | {
      code: "line_price_conflict";
      position: number;
      unitPrice: Micros;
      quantity: Micros;
      /** Was das Dokument als Gesamtbetrag nennt, und was Menge × Einzelpreis ergeben. */
      total: Cents;
      computed: Cents;
    };

/** Ein Betrag, wie ihn deutsche Rechnungen schreiben, mit bis zu `decimals` Nachkommastellen. */
export const euros = (value: number, decimals = 2): string =>
  new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: decimals,
  }).format(value);

/** Eine Menge, wie deutsche Rechnungen sie schreiben: 2500000 → „2,5“, 1000000000 → „1.000“. */
export const plainNumber = (micros: Micros): string =>
  new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 }).format(micros / 1e6);

const PLAIN: Record<PlainProblem, string> = {
  number_missing: "Die Rechnungsnummer fehlt.",
  issue_date_missing: "Das Rechnungsdatum fehlt.",
  due_date_invalid: "Das Fälligkeitsdatum ist kein Datum.",
  due_date_missing: "Das Fälligkeitsdatum fehlt.",
  service_invalid: "Der Leistungszeitraum ist kein Datum.",
  service_reversed: "Der Leistungszeitraum endet vor seinem Beginn.",
  currency_missing: "Die Währung fehlt (drei Buchstaben, z. B. EUR).",
  seller_name_missing: "Name des Rechnungsstellers fehlt.",
  seller_address_incomplete: "Anschrift des Rechnungsstellers ist unvollständig (Straße, PLZ, Ort).",
  seller_country_missing: "Land des Rechnungsstellers fehlt (zwei Buchstaben, z. B. DE).",
  seller_vat_id_without_country:
    "USt-IdNr. des Rechnungsstellers beginnt nicht mit dem Länderkürzel (z. B. DE123456789).",
  seller_tax_id_missing: "Der Rechnungssteller braucht eine USt-IdNr. oder eine Steuernummer.",
  seller_iban_invalid: "Die IBAN stimmt nicht.",
  buyer_name_missing: "Name des Empfängers fehlt.",
  buyer_address_incomplete: "Anschrift des Empfängers ist unvollständig (Straße, PLZ, Ort).",
  buyer_country_missing: "Land des Empfängers fehlt (zwei Buchstaben, z. B. DE).",
  buyer_vat_id_without_country:
    "USt-IdNr. des Empfängers beginnt nicht mit dem Länderkürzel (z. B. DE123456789).",
  no_lines: "Die Rechnung hat keine Positionen.",
  total_negative: "Der Rechnungsbetrag ist negativ; eine Gutschrift kann Schreibzeug noch nicht schreiben.",
};

/** Was hinter „Position 1“ steht. */
const LINE: Record<LineProblem, string> = {
  line_description_missing: " hat keine Beschreibung.",
  line_quantity_missing: " hat keine Menge.",
  line_quantity_unreadable: " hat keine lesbare Menge (z. B. 2,5; höchstens sechs Nachkommastellen).",
  line_price_unreadable:
    " hat keinen lesbaren Einzelpreis (z. B. 1.234,50; höchstens sechs Nachkommastellen).",
  line_price_only_gross:
    ": Im Dokument steht nur ein Preis mit Umsatzsteuer. Bitte den Nettopreis für eine Einheit eintragen.",
  line_price_negative:
    " hat einen negativen Einzelpreis; Rabatte als eigene Position kann Schreibzeug noch nicht schreiben.",
  line_tax_rate_invalid: " hat keinen gültigen Steuersatz (z. B. 19).",
};

/** Die Meldung auf Deutsch. */
export const germanText = (said: ProblemSaid): string => {
  if (!("position" in said)) return PLAIN[said.code];
  const position = `Position ${said.position}`;
  if (said.code === "line_price_gross")
    return `${position}: Im Dokument stehen ${euros(said.unitPrice / 1e6, 6)} als Einzelpreis mit Umsatzsteuer. Bitte den Nettopreis für eine Einheit eintragen.`;
  if (said.code !== "line_price_conflict") return position + LINE[said.code];
  const price = euros(said.unitPrice / 1e6, 6);
  return `${position}: Im Dokument stehen ${price} als Einzelpreis und ${euros(said.total / 100)} als Gesamtbetrag, aber ${plainNumber(said.quantity)} × ${price} sind ${euros(said.computed / 100)}. Bitte den Preis für eine Einheit eintragen, nach Abzug von Rabatt.`;
};
