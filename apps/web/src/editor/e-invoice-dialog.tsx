import { draftProblems, hasAllNumbers, type InvoiceDraft, totalsOf } from "@schreibzeug/einvoice/draft";
import { useEffect, useId, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import {
  draftFromForm,
  emptyLine,
  type InvoiceForm,
  lineTotalText,
  type PartyForm,
  type SellerForm,
} from "./e-invoice";
import { Field, Section } from "./e-invoice-fields";
import { LinesTable } from "./e-invoice-lines";
import { BankFields, InvoiceFields, PartyFields, TotalsList } from "./e-invoice-parts";
import { ProblemList, ProblemsProvider } from "./e-invoice-problems";
import { money } from "./invoice";

/** What the dialog starts from: the form filled from the document, and the total it states. */
export type EInvoiceStart = { form: InvoiceForm; statedTotal: number | undefined };

export type EInvoiceDialogProps = {
  start: EInvoiceStart | null;
  onClose: () => void;
  /** Makes and downloads the e-invoice; resolves with why it could not, or null once it is done. */
  onCreate: (draft: InvoiceDraft, seller: SellerForm, remember: boolean) => Promise<string | null>;
};

/**
 * "Als E-Rechnung (ZUGFeRD)": the invoice data as read from the document, to check and complete,
 * then a PDF/A-3 with the Factur-X XML. What the XML says comes from here, not from the page.
 */
export const EInvoiceDialog = ({ start, onClose, onCreate }: EInvoiceDialogProps) => (
  <Dialog open={start !== null} title={m.e_invoice_dialog_title()} large onClose={onClose}>
    {start && <EInvoiceForm start={start} onClose={onClose} onCreate={onCreate} />}
  </Dialog>
);

/** Zum obersten beanstandeten Feld, mit seiner Meldung im Bild; passt nicht beides hinein, geht das Feld vor. */
const goToFirstProblem = (form: HTMLElement | null) => {
  const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!field) return;
  const [message = ""] = (field.getAttribute("aria-describedby") ?? "").split(" ");
  field.focus({ preventScroll: true });
  document.getElementById(message)?.scrollIntoView({ block: "nearest" });
  (field.closest("label") ?? field).scrollIntoView({ block: "nearest" });
};

const EInvoiceForm = ({
  start,
  onClose,
  onCreate,
}: { start: EInvoiceStart } & Omit<EInvoiceDialogProps, "start">) => {
  const [form, setForm] = useState(start.form);
  const [remember, setRemember] = useState(true);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const draft = draftFromForm(form);
  // Ohne alle Zahlen keine Summen: Mit 0 gerechnet, sähen sie richtig aus.
  const totals = hasAllNumbers(draft) ? totalsOf(draft) : null;
  const problems = draftProblems(draft);
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Erst nach dem Zeichnen sind die Felder markiert; in der Reihenfolge der Seite kommt das oberste zuerst.
    if (tries > 0) goToFirstProblem(body.current);
  }, [tries]);
  const set = (patch: Partial<InvoiceForm>) => setForm((current) => ({ ...current, ...patch }));
  const setSeller = (patch: Partial<SellerForm>) =>
    setForm((current) => ({ ...current, seller: { ...current.seller, ...patch } }));
  const setBuyer = (patch: Partial<PartyForm>) =>
    setForm((current) => ({ ...current, buyer: { ...current.buyer, ...patch } }));
  // Ohne Positionen sagt das schon die Prüfung.
  const differs =
    start.statedTotal !== undefined &&
    totals !== null &&
    draft.lines.length > 0 &&
    start.statedTotal !== totals.gross;

  const create = async () => {
    setTries((count) => count + 1);
    setFailure(null);
    if (problems.length > 0 || !hasAllNumbers(draft)) return;
    setBusy(true);
    const problem = await onCreate(draft, form.seller, remember);
    setBusy(false);
    if (problem) setFailure(problem);
    else onClose();
  };

  return (
    <ProblemsProvider value={{ id, problems: tries > 0 ? problems : [] }}>
      <div ref={body} className="flex flex-col gap-5 [&_:is(label,input)]:scroll-my-8">
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.e_invoice_dialog_intro()}</p>

        <Section title={m.e_invoice_dialog_invoice()}>
          <InvoiceFields form={form} onChange={set} />
          <ProblemList of="invoice" />
        </Section>

        <div className="grid gap-5 md:grid-cols-2">
          <Section title={m.e_invoice_dialog_seller()}>
            <PartyFields at="seller" party={form.seller} onChange={setSeller} />
            <BankFields seller={form.seller} onChange={setSeller} />
            <ProblemList of="seller" />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              {m.e_invoice_dialog_remember()}
            </label>
          </Section>
          <Section title={m.e_invoice_dialog_buyer()}>
            <PartyFields at="buyer" party={form.buyer} onChange={setBuyer} />
            <Field
              label={m.e_invoice_dialog_buyer_reference()}
              value={form.buyerReference}
              onChange={(buyerReference) => set({ buyerReference })}
            />
            <ProblemList of="buyer" />
          </Section>
        </div>

        <Section title={m.e_invoice_dialog_lines()}>
          <LinesTable
            lines={form.lines}
            totals={draft.lines.map(lineTotalText)}
            showRate={form.taxMode === "regular"}
            onChange={(lines) => set({ lines })}
            onAdd={() => set({ lines: [...form.lines, emptyLine(form.lines.at(-1)?.taxRate)] })}
          />
          <ProblemList of="lines" />
          <TotalsList totals={totals} />
          {differs && (
            <p role="status" className="m-0 text-sm text-[var(--warning)]">
              {m.e_invoice_dialog_total_differs({
                stated: money(start.statedTotal ?? 0, "EUR"),
                computed: money(totals.gross, "EUR"),
              })}
            </p>
          )}
        </Section>

        <div role="alert" className="empty:hidden">
          <ProblemList of={null} />
        </div>
        {failure && (
          <p role="alert" className="m-0 text-sm text-[var(--danger)]">
            {failure}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" onClick={() => void create()} disabled={busy}>
            {busy ? m.e_invoice_dialog_creating() : m.e_invoice_dialog_create()}
          </Button>
        </div>
      </div>
    </ProblemsProvider>
  );
};
