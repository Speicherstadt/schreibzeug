import type { TaxMode, Totals } from "@schreibzeug/einvoice/draft";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";
import { Select } from "../ui/select";
import { type InvoiceForm, NO_AMOUNT, type PartyForm, type SellerForm } from "./e-invoice";
import { Field } from "./e-invoice-fields";
import { money } from "./invoice";

/** Nummer, Daten und Umsatzsteuer; auf dem Handy zwei Felder nebeneinander, damit ein Datum ganz zu lesen ist. */
export const InvoiceFields = ({
  form,
  onChange,
}: {
  form: InvoiceForm;
  onChange: (patch: Partial<InvoiceForm>) => void;
}) => (
  <div className="grid grid-cols-6 gap-2">
    <Field
      className="col-span-3 sm:col-span-2"
      label={m.e_invoice_dialog_number()}
      value={form.number}
      onChange={(number) => onChange({ number })}
      field="number"
    />
    <Field
      className="col-span-3 sm:col-span-2"
      label={m.e_invoice_dialog_issue_date()}
      type="date"
      value={form.issueDate}
      onChange={(issueDate) => onChange({ issueDate })}
      field="issueDate"
    />
    <Field
      className="col-span-3 sm:col-span-2"
      label={m.e_invoice_dialog_due_date()}
      type="date"
      value={form.dueDate}
      onChange={(dueDate) => onChange({ dueDate })}
      field="dueDate"
    />
    <Field
      className="col-span-3 sm:col-span-2"
      label={m.e_invoice_dialog_service_from()}
      type="date"
      value={form.serviceFrom}
      onChange={(serviceFrom) => onChange({ serviceFrom })}
      field="serviceFrom"
    />
    <Field
      className="col-span-3 sm:col-span-2"
      label={m.e_invoice_dialog_service_to()}
      type="date"
      value={form.serviceTo}
      onChange={(serviceTo) => onChange({ serviceTo })}
      field="serviceTo"
    />
    <label className="col-span-3 sm:col-span-2 flex flex-col gap-1 text-xs">
      <span className="text-[var(--muted-foreground)]">{m.e_invoice_dialog_vat()}</span>
      <Select
        height="sm"
        value={form.taxMode}
        onChange={(event) => onChange({ taxMode: event.target.value as InvoiceForm["taxMode"] })}
      >
        <option value="regular">{m.e_invoice_dialog_with_vat()}</option>
        <option value="small-business">{m.e_invoice_dialog_small_business()}</option>
      </Select>
    </label>
  </div>
);

/** Name, Anschrift und Kennungen des Rechnungsstellers oder des Empfängers. */
export const PartyFields = ({
  at,
  party,
  onChange,
}: {
  at: "seller" | "buyer";
  party: PartyForm;
  onChange: (patch: Partial<PartyForm>) => void;
}) => (
  <div className="grid grid-cols-6 gap-2">
    <Field
      className="col-span-6"
      label={m.e_invoice_dialog_name()}
      value={party.name}
      onChange={(name) => onChange({ name })}
      field={`${at}.name`}
    />
    <Field
      className="col-span-6"
      label={m.e_invoice_dialog_street()}
      value={party.street}
      onChange={(street) => onChange({ street })}
      field={`${at}.street`}
    />
    <Field
      className="col-span-2"
      label={m.e_invoice_dialog_postcode()}
      value={party.postcode}
      onChange={(postcode) => onChange({ postcode })}
      field={`${at}.postcode`}
    />
    <Field
      className="col-span-3"
      label={m.e_invoice_dialog_city()}
      value={party.city}
      onChange={(city) => onChange({ city })}
      field={`${at}.city`}
    />
    <Field
      className="col-span-1 [&>span]:break-normal"
      label={m.e_invoice_dialog_country()}
      value={party.country}
      onChange={(country) => onChange({ country })}
      field={`${at}.country`}
    />
    <Field
      className="col-span-3"
      label={m.e_invoice_dialog_vat_id()}
      value={party.vatId}
      onChange={(vatId) => onChange({ vatId })}
      field={`${at}.vatId`}
    />
    <Field
      className="col-span-3"
      label={m.e_invoice_dialog_email()}
      type="email"
      value={party.email}
      onChange={(email) => onChange({ email })}
    />
  </div>
);

/** Was nur der Rechnungssteller hat: Steuernummer und Bankverbindung. */
export const BankFields = ({
  seller,
  onChange,
}: {
  seller: SellerForm;
  onChange: (patch: Partial<SellerForm>) => void;
}) => (
  <div className="grid grid-cols-6 gap-2">
    <Field
      className="col-span-3"
      label={m.e_invoice_dialog_tax_number()}
      value={seller.taxNumber}
      onChange={(taxNumber) => onChange({ taxNumber })}
      field="seller.taxNumber"
    />
    <Field
      className="col-span-3"
      label={m.e_invoice_dialog_bic()}
      value={seller.bic}
      onChange={(bic) => onChange({ bic })}
    />
    <Field
      className="col-span-6"
      label={m.e_invoice_dialog_iban()}
      value={seller.iban}
      onChange={(iban) => onChange({ iban })}
      field="seller.iban"
    />
  </div>
);

/** Ein Betrag; fehlt er noch, hört man statt des Strichs, warum. */
export const Amount = ({ text }: { text: string }) =>
  text === NO_AMOUNT ? (
    <span className="relative">
      <span aria-hidden="true">{NO_AMOUNT}</span>
      <span className="sr-only">{m.e_invoice_dialog_no_amount()}</span>
    </span>
  ) : (
    text
  );

/** Was die Positionen ergeben; `null`, solange dafür eine Zahl fehlt. */
export const TotalsList = ({ totals }: { totals: Totals | null }) => (
  <dl
    className="m-0 ml-auto grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm tabular-nums"
    aria-label={m.e_invoice_dialog_totals()}
  >
    <dt className="text-[var(--muted-foreground)]">{m.e_invoice_dialog_net()}</dt>
    <dd className="m-0 text-right">
      <Amount text={totals ? money(totals.net, "EUR") : NO_AMOUNT} />
    </dd>
    <dt className="text-[var(--muted-foreground)]">{m.e_invoice_dialog_vat()}</dt>
    <dd className="m-0 text-right">
      <Amount text={totals ? money(totals.tax, "EUR") : NO_AMOUNT} />
    </dd>
    <dt className="font-medium">{m.e_invoice_dialog_gross()}</dt>
    <dd className="m-0 text-right font-medium">
      <Amount text={totals ? money(totals.gross, "EUR") : NO_AMOUNT} />
    </dd>
  </dl>
);

/** So lange bleibt ein Text aus, der sich noch ändert: Beim Tippen käme er sonst mit jeder Ziffer neu. */
const SETTLED_MS = 1_000;

/** Der Text, sobald er sich eine Weile nicht geändert hat, bis dahin nichts. */
const useSettled = (text: string): string => {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    // Sonst stünde ein Text, der schon einmal da war, sofort wieder da.
    setSettled("");
    const timer = setTimeout(() => setSettled(text), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled === text ? text : "";
};

/**
 * Unter den Summen: warum noch keine dastehen, oder dass sie nicht die im Dokument sind. Die Zeile ist immer da, damit
 * ein Screenreader ihren Text ansagt.
 */
export const TotalsNotice = ({
  totals,
  statedTotal,
  taxMode,
}: {
  totals: Totals | null;
  statedTotal: number | undefined;
  taxMode: TaxMode;
}) => {
  const other = useSettled(
    totals !== null && statedTotal !== undefined && statedTotal !== totals.gross
      ? m.e_invoice_dialog_total_differs({
          stated: money(statedTotal, "EUR"),
          computed: money(totals.gross, "EUR"),
        })
      : "",
  );
  const needed =
    taxMode === "small-business"
      ? m.e_invoice_dialog_no_totals_without_vat()
      : m.e_invoice_dialog_no_totals();
  return (
    <p
      role="status"
      data-testid="totals-notice"
      className={`m-0 self-end text-sm text-pretty hyphens-auto [overflow-wrap:anywhere] empty:sr-only ${totals ? "text-[var(--warning)]" : "text-[var(--muted-foreground)]"}`}
    >
      {totals ? other : needed}
    </p>
  );
};
