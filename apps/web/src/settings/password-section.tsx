import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { useAccount } from "../account/context";
import { PasswordField } from "../account/password-field";
import { isWrongPassword, PASSWORD_MAX, PASSWORD_MIN } from "../api/account";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";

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
    // Mit den Werten vom Abschicken, nicht mit dem, was beim Senden in den Feldern steht, und ohne Netz gleich
    // gescheitert: Sonst setzte die App später ein halb getipptes Passwort (#386).
    mutationFn: ({ current, next }: Pick<typeof EMPTY, "current" | "next">) =>
      account.changePassword({ currentPassword: current, newPassword: next }),
    networkMode: "always",
    // Die übergebenen Passwörter blieben sonst nach dem Verlassen der Seite noch fünf Minuten im Mutation-Cache.
    gcTime: 0,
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
    change.mutate(values);
  };
  const error = mismatch ? m.password_section_mismatch() : change.isError ? change.error.message : null;
  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
      <PasswordField
        ref={currentRef}
        label={m.password_section_current()}
        autoComplete="current-password"
        errorId={wrongCurrent ? errorId : undefined}
        value={values.current}
        onChange={set("current")}
      />
      <PasswordField
        label={m.password_section_new()}
        hint={m.password_section_new_hint({ min: String(PASSWORD_MIN) })}
        autoComplete="new-password"
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
        value={values.next}
        onChange={set("next")}
      />
      <PasswordField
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
        <p id={errorId} role="alert" className="m-0 text-sm text-[var(--danger)]">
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
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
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
