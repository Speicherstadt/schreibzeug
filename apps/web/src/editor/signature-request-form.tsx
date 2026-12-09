import { INVITE_DAYS, MAX_SIGNERS, type SignatureField } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { daysLabel } from "../files/invite-links";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Select } from "../ui/select";
import { FieldPage, type PlacedField } from "./signature-field-page";
import { fieldAt, moveField } from "./signature-fields";

type Days = (typeof INVITE_DAYS)[number];
type SignerDraft = { name: string; email: string; fields: SignatureField[] };

export type RequestInput = { signers: SignerDraft[]; days: Days };

export type RequestFormProps = {
  /** Die Seiten, wie ein Leser sie zeigt (pdf-sign `shownPages`). */
  pages: ShownPage[];
  /** Das Bild einer Seite, null, solange die Engine es nicht malt. */
  imageOf: (page: number) => string | null;
  pending: boolean;
  failure: string | null;
  onSubmit: (input: RequestInput) => void;
  onCancel: () => void;
};

const inputClass =
  "h-9 min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm outline-none focus:border-[var(--foreground)]";

const empty = (): SignerDraft => ({ name: "", email: "", fields: [] });

/**
 * Wer unterschreiben soll und wo: je Person Name und Adresse, ihre Felder auf den Seiten (ein Klick
 * setzt eins für die gewählte Person), und wie lange die Links gelten.
 */
export const RequestForm = ({ pages, imageOf, pending, failure, onSubmit, onCancel }: RequestFormProps) => {
  const [signers, setSigners] = useState<SignerDraft[]>([empty()]);
  const [active, setActive] = useState(0);
  const [page, setPage] = useState(0);
  const [days, setDays] = useState<Days>(7);
  const shown = pages[page];
  const image = imageOf(page);

  const update = (index: number, change: (signer: SignerDraft) => SignerDraft) =>
    setSigners((all) => all.map((signer, at) => (at === index ? change(signer) : signer)));
  const changeField = (placed: PlacedField, change: (field: SignatureField) => SignatureField | null) =>
    update(placed.signer, (signer) => ({
      ...signer,
      fields: signer.fields.flatMap((field, at) => {
        if (at !== placed.index) return [field];
        const changed = change(field);
        return changed ? [changed] : [];
      }),
    }));
  const addField = (point: { x: number; y: number }) =>
    shown &&
    update(active, (signer) => ({
      ...signer,
      fields: [...signer.fields, fieldAt(page, point, shown.width / shown.height)],
    }));
  const placed: PlacedField[] = signers.flatMap((signer, at) =>
    signer.fields.flatMap((field, index) =>
      field.page === page
        ? [
            {
              signer: at,
              index,
              field,
              name: signer.name.trim() || m.signature_request_form_person({ number: String(at + 1) }),
            },
          ]
        : [],
    ),
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({ signers, days });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_form_intro()}</p>
      <SignerRows signers={signers} active={active} onActive={setActive} onChange={setSigners} />

      <div className="flex flex-col gap-2">
        <PageNavigation
          page={page}
          pages={pages.length}
          onPage={setPage}
          onAddField={() => addField({ x: 0.75, y: 0.85 })}
        />
        <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.signature_request_form_place_hint()}</p>
        {image ? (
          <FieldPage
            image={image}
            page={page}
            fields={placed}
            active={active}
            onAdd={addField}
            onMove={(field, dx, dy) => changeField(field, (current) => moveField(current, dx, dy))}
            onRemove={(field) => changeField(field, () => null)}
          />
        ) : (
          <p className="m-0 text-sm text-[var(--muted-foreground)]">
            {m.signature_request_form_page_loading()}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={m.signature_request_form_valid()}
          value={days}
          onChange={(event) => setDays(Number(event.target.value) as Days)}
        >
          {INVITE_DAYS.map((value) => (
            <option key={value} value={value}>
              {daysLabel(value)}
            </option>
          ))}
        </Select>
        <span className="flex-1" />
        <Button variant="ghost" onClick={onCancel}>
          {m.common_cancel()}
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {m.signature_request_form_submit()}
        </Button>
      </div>
      {failure && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {failure}
        </p>
      )}
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
    </form>
  );
};

type SignerRowsProps = {
  signers: SignerDraft[];
  active: number;
  onActive: (index: number) => void;
  onChange: (signers: SignerDraft[]) => void;
};

/** Je Person Name und Adresse; der Knopf links wählt, wessen Felder ein Klick auf die Seite setzt. */
const SignerRows = ({ signers, active, onActive, onChange }: SignerRowsProps) => {
  const id = useId();
  const change = (index: number, value: Partial<SignerDraft>) =>
    onChange(signers.map((signer, at) => (at === index ? { ...signer, ...value } : signer)));
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-2 text-sm font-medium">{m.signature_request_form_people()}</legend>
      {signers.map((signer, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Die Reihenfolge ist die der Personen; es gibt keinen anderen Schlüssel.
        <div key={at} className="flex flex-wrap items-center gap-2">
          <input
            type="radio"
            name={`${id}-active`}
            checked={active === at}
            aria-label={m.signature_request_form_place_for({ number: String(at + 1) })}
            onChange={() => onActive(at)}
          />
          <input
            className={`${inputClass} flex-1`}
            value={signer.name}
            placeholder={m.signature_request_form_name()}
            aria-label={m.signature_request_form_name_of({ number: String(at + 1) })}
            onChange={(event) => change(at, { name: event.target.value })}
          />
          <input
            className={`${inputClass} flex-1`}
            type="email"
            value={signer.email}
            placeholder={m.signature_request_form_email()}
            aria-label={m.signature_request_form_email_of({ number: String(at + 1) })}
            onChange={(event) => change(at, { email: event.target.value })}
          />
          <span className="text-xs text-[var(--muted-foreground)]">
            {m.signature_request_form_field_count({ count: String(signer.fields.length) })}
          </span>
          {signers.length > 1 && (
            <Button
              variant="ghost"
              aria-label={m.signature_request_form_remove({ number: String(at + 1) })}
              onClick={() => {
                onChange(signers.filter((_, other) => other !== at));
                onActive(0);
              }}
            >
              <Trash2 size={15} />
            </Button>
          )}
        </div>
      ))}
      {signers.length < MAX_SIGNERS && (
        <Button variant="ghost" className="self-start" onClick={() => onChange([...signers, empty()])}>
          <Plus size={15} /> {m.signature_request_form_add_person()}
        </Button>
      )}
    </fieldset>
  );
};

type PageNavigationProps = {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  onAddField: () => void;
};

/** Vor und zurück durch die Seiten, und ein Feld ohne Maus: unten rechts auf der gezeigten Seite. */
const PageNavigation = ({ page, pages, onPage, onAddField }: PageNavigationProps) => (
  <div className="flex flex-wrap items-center gap-2">
    <Button
      variant="ghost"
      aria-label={m.signature_request_form_previous_page()}
      disabled={page === 0}
      onClick={() => onPage(page - 1)}
    >
      <ChevronLeft size={15} />
    </Button>
    <span className="text-sm" aria-live="polite">
      {m.signature_request_form_page({ page: String(page + 1), pages: String(pages) })}
    </span>
    <Button
      variant="ghost"
      aria-label={m.signature_request_form_next_page()}
      disabled={page >= pages - 1}
      onClick={() => onPage(page + 1)}
    >
      <ChevronRight size={15} />
    </Button>
    <span className="flex-1" />
    <Button variant="outline" onClick={onAddField}>
      {m.signature_request_form_add_field()}
    </Button>
  </div>
);
