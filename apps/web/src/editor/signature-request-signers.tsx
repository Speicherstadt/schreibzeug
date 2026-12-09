import { MAX_SIGNERS } from "@schreibzeug/files-api";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { useFocusLater } from "../ui/use-focus-later";
import { emptySigner, moveSigner, type SignerDraft, type SignerProblem } from "./signature-fields";

/*
 * Die Personen im Formular „Unterschriften anfordern“ (signature-request-form.tsx): je Person Name,
 * Adresse, wessen Felder ein Klick setzt, und, der Reihe nach, ihre Stelle.
 */

const inputClass =
  "h-9 w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm outline-none focus:border-[var(--foreground)] aria-[invalid=true]:border-red-600 sm:w-auto sm:flex-1";

const PROBLEMS: Record<SignerProblem, (number: string) => string> = {
  name: (number) => m.signature_request_form_missing_name({ number }),
  email: (number) => m.signature_request_form_missing_email({ number }),
  fields: (number) => m.signature_request_form_missing_fields({ number }),
};

export const nameOf = (signer: SignerDraft, at: number) =>
  signer.name.trim() || m.signature_request_form_person({ number: String(at + 1) });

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
  /** Was eben verschoben wurde, für die Live-Region des Dialogs. */
  onNotice: (text: string | null) => void;
};

/** Je Person Name und Adresse; „Felder“ wählt, wessen Felder ein Klick auf die Seite setzt. */
export const SignerRows = ({
  id,
  signers,
  problems,
  active,
  ordered,
  onActive,
  onChange,
  onNotice,
}: SignerRowsProps) => {
  const focusLater = useFocusLater();
  const change = (index: number, value: Partial<SignerDraft>) =>
    onChange(signers.map((signer, at) => (at === index ? { ...signer, ...value } : signer)));
  // Was eben verschoben wurde: Ansage, und der Fokus wandert mit (sonst schöbe ein zweites Enter zurück).
  const move = (at: number, by: -1 | 1) => {
    const to = at + by;
    const signer = signers[at];
    if (!signer) return;
    onChange(moveSigner(signers, at, by));
    if (active === at) onActive(to);
    else if (active === to) onActive(at);
    // Ohne Namen heißt die Person nach ihrer Stelle: also schon nach der neuen.
    onNotice(m.signature_request_form_moved({ name: nameOf(signer, to), number: String(to + 1) }));
    // Am Rand ist der Pfeil in diese Richtung aus; dann der andere.
    const edge = by < 0 ? to === 0 : to === signers.length - 1;
    const direction = by < 0 !== edge ? "up" : "down";
    focusLater(() => document.getElementById(`${id}-${direction}-${to}`));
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
            onNotice(null);
            // Der Knopf ist mit der Person weg: der Fokus auf die vorige.
            focusLater(() => document.getElementById(`${id}-name-${Math.max(0, at - 1)}`));
          }}
        />
      ))}
      {signers.length < MAX_SIGNERS && (
        <Button
          variant="ghost"
          className="self-start"
          onClick={() => {
            onChange([...signers, emptySigner()]);
            onNotice(null);
          }}
        >
          <Plus size={15} /> {m.signature_request_form_add_person()}
        </Button>
      )}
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
          <input
            type="radio"
            name={`${id}-active`}
            checked={active}
            onChange={onActive}
            className="accent-[var(--foreground)]"
          />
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
          spellCheck={false}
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
        {/* Abgesetzt von „nach unten“: ein Fehltipp entfernte sonst Person und Felder. */}
        {removable && (
          <Button
            variant="ghost"
            className="ml-3"
            aria-label={m.signature_request_form_remove({ number })}
            onClick={onRemove}
          >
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
export const OrderChoice = ({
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
        className="accent-[var(--foreground)]"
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
