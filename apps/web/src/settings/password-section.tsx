import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, type InputHTMLAttributes, type Ref, useId, useRef, useState } from "react";
import { useAccount } from "../account/context";
import { isWrongPassword } from "../api/account";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";

/**
 * Die Grenzen des Servers (@speicherstadt/auth-baseline PASSWORD_MIN, PASSWORD_MAX), schon im Browser
 * geprüft: Ein zu kurzes Passwort kostet so keinen der wenigen Versuche je zehn Sekunden.
 */
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

const inputClass =
  "h-9 max-sm:h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm outline-none focus:border-[var(--foreground)] aria-invalid:border-red-500";

type FieldProps = {
  label: string;
  hint?: string;
  /** Die Fehlermeldung, die zu diesem Feld gehört: Das Feld ist dann ungültig und verweist auf sie. */
  errorId?: string | undefined;
  ref?: Ref<HTMLInputElement>;
} & InputHTMLAttributes<HTMLInputElement>;

const Field = ({ label, hint, errorId, ref, ...input }: FieldProps) => {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, errorId ?? null].filter(Boolean).join(" ");
  // Der Hinweis steht außerhalb des Labels: Ein Screenreader liest ihn nach dem Namen, nicht als Teil davon.
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        type="password"
        required
        className={inputClass}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...input}
      />
      {hint && (
        <span id={`${id}-hint`} className="text-xs text-[var(--muted-foreground)]">
          {hint}
        </span>
      )}
    </div>
  );
};

/** Was die Person eingibt; das neue Passwort zweimal, damit ein Tippfehler sie nicht aussperrt. */
const EMPTY = { current: "", next: "", repeat: "" };

const ChangeForm = () => {
  const account = useAccount();
  const [values, setValues] = useState(EMPTY);
  const [mismatch, setMismatch] = useState(false);
  const errorId = useId();
  const currentRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLInputElement>(null);
  const change = useMutation({
    mutationFn: () => account.changePassword({ currentPassword: values.current, newPassword: values.next }),
    onSuccess: () => setValues(EMPTY),
    // Nur ein falsches aktuelles Passwort führt in sein Feld; nach Limit oder Netzfehler bleibt der Fokus.
    onError: (error) => {
      if (isWrongPassword(error)) currentRef.current?.focus();
    },
  });
  const wrongCurrent = change.isError && isWrongPassword(change.error);
  // Eine Meldung verschwindet, sobald die Person das Feld korrigiert, zu dem sie gehört.
  const set = (key: keyof typeof EMPTY) => (event: { target: { value: string } }) => {
    setValues((before) => ({ ...before, [key]: event.target.value }));
    if (key === "current" && wrongCurrent) change.reset();
    if (key !== "current") setMismatch(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Ein zweites Absenden, solange das erste läuft (Enter im Feld, zweiter Klick), zählt nicht.
    if (change.isPending) return;
    const differ = values.next !== values.repeat;
    setMismatch(differ);
    if (differ) {
      change.reset();
      repeatRef.current?.focus();
      return;
    }
    change.mutate();
  };
  const error = mismatch ? m.password_section_mismatch() : change.isError ? change.error.message : null;
  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
      <Field
        ref={currentRef}
        label={m.password_section_current()}
        autoComplete="current-password"
        errorId={wrongCurrent ? errorId : undefined}
        value={values.current}
        onChange={set("current")}
      />
      <Field
        label={m.password_section_new()}
        hint={m.password_section_new_hint({ min: String(PASSWORD_MIN) })}
        autoComplete="new-password"
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
        value={values.next}
        onChange={set("next")}
      />
      <Field
        ref={repeatRef}
        label={m.password_section_repeat()}
        autoComplete="new-password"
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
        value={values.repeat}
        onChange={set("repeat")}
        errorId={mismatch ? errorId : undefined}
      />
      {/* aria-disabled statt disabled: Ein abgeschalteter Knopf verliert den Fokus an die Seite, und die
          Tastatur finge nach der Änderung oben wieder an. */}
      <Button
        type="submit"
        variant="outline"
        className={`self-start ${TOUCH_SIZE} aria-disabled:opacity-40`}
        aria-disabled={change.isPending || undefined}
      >
        {m.password_section_change()}
      </Button>
      {error && (
        <p id={errorId} role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {change.isSuccess && (
        <p role="status" className="m-0 text-sm">
          {m.password_section_changed()}
        </p>
      )}
    </form>
  );
};

/**
 * Das eigene Passwort ändern, mit dem aktuellen. Ein Konto, das sich nur über den anderen Dienst
 * (Kontext) anmeldet, hat hier keins; es wird dort geändert (docs/accounts.md).
 */
export const PasswordSection = () => {
  const account = useAccount();
  const { info } = useFiles();
  const hasPassword = useQuery(account.hasPassword);
  const provider = info.mode === "server" ? info.oidc : undefined;
  return (
    <section aria-label={m.password_section_title()} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-base font-semibold">{m.password_section_title()}</h2>
        {hasPassword.data === true && (
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.password_section_hint()}</p>
        )}
      </div>
      {hasPassword.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {hasPassword.error.message}
        </p>
      )}
      {hasPassword.data === true && <ChangeForm />}
      {hasPassword.data === false && (
        <p className="m-0 text-sm text-[var(--muted-foreground)]">
          {provider ? m.password_section_provider({ provider: provider.name }) : m.account_no_password()}
        </p>
      )}
    </section>
  );
};
