import { INVITE_DAYS, MAX_SIGNERS } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { daysLabel } from "../files/invite-links";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Select } from "../ui/select";
import { FieldPage } from "./signature-field-page";
import {
  changeField,
  emptySigner,
  fieldAt,
  moveField,
  moveSigner,
  placedOn,
  problemOf,
  type SignerDraft,
  type SignerProblem,
} from "./signature-fields";

type Days = (typeof INVITE_DAYS)[number];

export type RequestInput = { signers: SignerDraft[]; days: Days; ordered: boolean };

export type RequestFormProps = {
  /** Die Seiten, wie ein Leser sie zeigt (pdf-sign `shownPages`). */
  pages: ShownPage[];
  /** Das Bild einer Seite; null, wenn die Engine sie nicht malt (dann eine weiße Fläche). */
  imageOf: (page: number) => string | null;
  pending: boolean;
  failure: string | null;
  onSubmit: (input: RequestInput) => void;
  onCancel: () => void;
};

const inputClass =
  "h-9 w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm outline-none focus:border-[var(--foreground)] aria-[invalid=true]:border-red-600 sm:w-auto sm:flex-1";

const PROBLEMS: Record<SignerProblem, (number: string) => string> = {
  name: (number) => m.signature_request_form_missing_name({ number }),
  email: (number) => m.signature_request_form_missing_email({ number }),
  fields: (number) => m.signature_request_form_missing_fields({ number }),
};

const nameOf = (signer: SignerDraft, at: number) =>
  signer.name.trim() || m.signature_request_form_person({ number: String(at + 1) });

/**
 * Wer unterschreiben soll und wo: je Person Name und Adresse, ihre Felder auf den Seiten (ein Klick
 * setzt eins für die gewählte Person), und wie lange die Links gelten. Was fehlt, steht an der
 * Person, und der Fokus geht zur ersten Lücke.
 */
export const RequestForm = ({ pages, imageOf, pending, failure, onSubmit, onCancel }: RequestFormProps) => {
  const [signers, setSigners] = useState<SignerDraft[]>([emptySigner()]);
  const [active, setActive] = useState(0);
  const [page, setPage] = useState(0);
  const [days, setDays] = useState<Days>(7);
  const [ordered, setOrdered] = useState(false);
  const [tried, setTried] = useState(false);
  const id = useId();
  const shown = pages[page];
  const problems = signers.map(problemOf);

  const addField = (point: { x: number; y: number }) => {
    if (!shown) return;
    const field = fieldAt(page, point, shown.width / shown.height);
    setSigners((all) =>
      all.map((signer, at) => (at === active ? { ...signer, fields: [...signer.fields, field] } : signer)),
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const first = problems.findIndex(Boolean);
    if (first < 0) return onSubmit({ signers, days, ordered: ordered && signers.length > 1 });
    const problem = problems[first];
    if (problem === "fields") setActive(first);
    document.getElementById(`${id}-${problem === "email" ? "email" : "name"}-${first}`)?.focus();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_form_intro()}</p>
      <SignerRows
        id={id}
        signers={signers}
        problems={tried ? problems : signers.map(() => null)}
        active={active}
        ordered={ordered}
        onActive={setActive}
        onChange={setSigners}
      />
      {signers.length > 1 && <OrderChoice id={id} ordered={ordered} onOrdered={setOrdered} />}
      <div className="flex flex-col gap-2">
        <PageNavigation
          page={page}
          pages={pages.length}
          onPage={setPage}
          onAddField={() => addField({ x: 0.75, y: 0.85 })}
        />
        <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.signature_request_form_place_hint()}</p>
        {shown && (
          <FieldPage
            image={imageOf(page)}
            aspect={shown.width / shown.height}
            page={page}
            fields={placedOn(signers, page, nameOf)}
            active={active}
            onAdd={addField}
            onMove={(placed, dx, dy) =>
              setSigners((all) => changeField(all, placed, (f) => moveField(f, dx, dy)))
            }
            onRemove={(placed) => setSigners((all) => changeField(all, placed, () => null))}
          />
        )}
      </div>
      <FormFooter id={id} days={days} onDays={setDays} pending={pending} onCancel={onCancel} />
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
  id: string;
  signers: SignerDraft[];
  /** Was je Person fehlt, sobald einmal abgeschickt wurde. */
  problems: Array<SignerProblem | null>;
  active: number;
  /** Der Reihe nach: Dann lassen sich die Personen nach oben und unten schieben. */
  ordered: boolean;
  onActive: (index: number) => void;
  onChange: (signers: SignerDraft[]) => void;
};

/** Je Person Name und Adresse; „Felder“ wählt, wessen Felder ein Klick auf die Seite setzt. */
const SignerRows = ({ id, signers, problems, active, ordered, onActive, onChange }: SignerRowsProps) => {
  const change = (index: number, value: Partial<SignerDraft>) =>
    onChange(signers.map((signer, at) => (at === index ? { ...signer, ...value } : signer)));
  // Was eben verschoben wurde: Ansage, und der Fokus wandert mit (sonst schöbe ein zweites Enter zurück).
  const [moved, setMoved] = useState("");
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    if (!signers || !focusAfter.current) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  }, [signers]);
  const move = (at: number, by: -1 | 1) => {
    const to = at + by;
    const signer = signers[at];
    if (!signer) return;
    onChange(moveSigner(signers, at, by));
    if (active === at) onActive(to);
    else if (active === to) onActive(at);
    setMoved(m.signature_request_form_moved({ name: nameOf(signer, at), number: String(to + 1) }));
    // Am Rand ist der Pfeil in diese Richtung aus; dann der andere.
    const edge = by < 0 ? to === 0 : to === signers.length - 1;
    const direction = by < 0 !== edge ? "up" : "down";
    focusAfter.current = `${id}-${direction}-${to}`;
  };
  return (
    <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
      <legend className="mb-2 text-sm font-medium">{m.signature_request_form_people()}</legend>
      {signers.map((signer, at) => (
        <SignerRow
          // biome-ignore lint/suspicious/noArrayIndexKey: Die Reihenfolge ist die der Personen; es gibt keinen anderen Schlüssel.
          key={at}
          id={id}
          at={at}
          signer={signer}
          problem={problems[at] ?? null}
          active={active === at}
          removable={signers.length > 1}
          movable={ordered ? { up: at > 0, down: at < signers.length - 1 } : null}
          onMove={(by) => move(at, by)}
          onActive={() => onActive(at)}
          onChange={(value) => change(at, value)}
          onRemove={() => {
            onChange(signers.filter((_, other) => other !== at));
            onActive(0);
          }}
        />
      ))}
      {signers.length < MAX_SIGNERS && (
        <Button variant="ghost" className="self-start" onClick={() => onChange([...signers, emptySigner()])}>
          <Plus size={15} /> {m.signature_request_form_add_person()}
        </Button>
      )}
      <p role="status" className="sr-only">
        {moved}
      </p>
    </fieldset>
  );
};

type SignerRowProps = {
  id: string;
  at: number;
  signer: SignerDraft;
  problem: SignerProblem | null;
  active: boolean;
  removable: boolean;
  /** Wohin die Person sich schieben lässt; null ohne Reihenfolge. */
  movable: { up: boolean; down: boolean } | null;
  onMove: (by: -1 | 1) => void;
  onActive: () => void;
  onChange: (value: Partial<SignerDraft>) => void;
  onRemove: () => void;
};

/** Eine Person: wählen, Name, Adresse, wie viele Felder, entfernen, und was ihr fehlt. */
const SignerRow = ({
  id,
  at,
  signer,
  problem,
  active,
  removable,
  movable,
  onMove,
  onActive,
  onChange,
  onRemove,
}: SignerRowProps) => {
  const number = String(at + 1);
  const hint = `${id}-problem-${at}`;
  const invalid = (which: SignerProblem) => ({
    "aria-invalid": problem === which,
    "aria-describedby": problem ? hint : undefined,
  });
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-h-9 cursor-pointer items-center gap-2 pr-1 text-sm">
          <input type="radio" name={`${id}-active`} checked={active} onChange={onActive} />
          <span>{m.signature_request_form_fields_of({ number })}</span>
        </label>
        <input
          id={`${id}-name-${at}`}
          className={inputClass}
          value={signer.name}
          placeholder={m.signature_request_form_name()}
          aria-label={m.signature_request_form_name_of({ number })}
          {...invalid("name")}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <input
          id={`${id}-email-${at}`}
          className={inputClass}
          type="email"
          value={signer.email}
          placeholder={m.signature_request_form_email()}
          aria-label={m.signature_request_form_email_of({ number })}
          {...invalid("email")}
          onChange={(event) => onChange({ email: event.target.value })}
        />
        <span className="text-xs text-[var(--muted-foreground)]">
          {m.signature_request_form_field_count({ count: String(signer.fields.length) })}
        </span>
        {movable && (
          <span className="flex gap-1">
            <Button
              id={`${id}-up-${at}`}
              variant="ghost"
              aria-label={m.signature_request_form_up({ number })}
              disabled={!movable.up}
              onClick={() => onMove(-1)}
            >
              <ArrowUp size={15} />
            </Button>
            <Button
              id={`${id}-down-${at}`}
              variant="ghost"
              aria-label={m.signature_request_form_down({ number })}
              disabled={!movable.down}
              onClick={() => onMove(1)}
            >
              <ArrowDown size={15} />
            </Button>
          </span>
        )}
        {removable && (
          <Button variant="ghost" aria-label={m.signature_request_form_remove({ number })} onClick={onRemove}>
            <Trash2 size={15} />
          </Button>
        )}
      </div>
      {problem && (
        <p id={hint} className="m-0 text-sm text-red-600 dark:text-red-400">
          {PROBLEMS[problem](number)}
        </p>
      )}
    </div>
  );
};

/** Der Reihe nach unterschreiben: an oder aus, und was das heißt. */
const OrderChoice = ({
  id,
  ordered,
  onOrdered,
}: {
  id: string;
  ordered: boolean;
  onOrdered: (ordered: boolean) => void;
}) => (
  <div className="flex flex-col gap-1">
    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={ordered}
        aria-describedby={`${id}-ordered-hint`}
        onChange={(event) => onOrdered(event.target.checked)}
      />
      {m.signature_request_form_ordered()}
    </label>
    <p id={`${id}-ordered-hint`} className="m-0 text-xs text-[var(--muted-foreground)]">
      {m.signature_request_form_ordered_hint()}
    </p>
  </div>
);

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

type FormFooterProps = {
  id: string;
  days: Days;
  onDays: (days: Days) => void;
  pending: boolean;
  onCancel: () => void;
};

/** Wie lange die Links gelten, Abbrechen und Absenden. */
const FormFooter = ({ id, days, onDays, pending, onCancel }: FormFooterProps) => (
  <div className="flex flex-wrap items-center gap-2">
    <label htmlFor={`${id}-days`} className="text-sm">
      {m.signature_request_form_valid()}
    </label>
    <Select id={`${id}-days`} value={days} onChange={(event) => onDays(Number(event.target.value) as Days)}>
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
);
