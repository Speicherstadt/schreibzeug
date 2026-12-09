import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, type InputHTMLAttributes, type Ref, useId, useRef, useState } from "react";
import { useAccount } from "../account/context";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";

const inputClass =
  "h-9 max-sm:h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm outline-none focus:border-[var(--foreground)]";

const Field = ({
  label,
  hint,
  ref,
  ...input
}: { label: string; hint?: string; ref?: Ref<HTMLInputElement> } & InputHTMLAttributes<HTMLInputElement>) => {
  const id = useId();
  // The hint stays outside the label: a screen reader reads it after the name, not as part of it.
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
        {...(hint ? { "aria-describedby": `${id}-hint` } : {})}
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

/** What the person typed; the new password twice, so a typo does not lock them out. */
const EMPTY = { current: "", next: "", repeat: "" };

const ChangeForm = () => {
  const account = useAccount();
  const [values, setValues] = useState(EMPTY);
  const [mismatch, setMismatch] = useState(false);
  const currentRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLInputElement>(null);
  const change = useMutation({
    mutationFn: () => account.changePassword({ currentPassword: values.current, newPassword: values.next }),
    onSuccess: () => setValues(EMPTY),
    // A wrong current password is the likeliest failure: back to where it is typed.
    onError: () => currentRef.current?.focus(),
  });
  const set = (key: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((before) => ({ ...before, [key]: event.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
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
        value={values.current}
        onChange={set("current")}
      />
      <Field
        label={m.password_section_new()}
        hint={m.password_section_new_hint()}
        autoComplete="new-password"
        value={values.next}
        onChange={set("next")}
      />
      <Field
        ref={repeatRef}
        label={m.password_section_repeat()}
        autoComplete="new-password"
        value={values.repeat}
        onChange={set("repeat")}
        aria-invalid={mismatch || undefined}
      />
      <Button
        type="submit"
        variant="outline"
        className={`self-start ${TOUCH_SIZE}`}
        disabled={change.isPending}
      >
        {m.password_section_change()}
      </Button>
      {error && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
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
 * Changing one's own password, with the current one. An account that signs in only through the
 * other service (Kontext) has none here; it is changed there (docs/accounts.md).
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
