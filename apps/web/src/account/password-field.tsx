import { type InputHTMLAttributes, type Ref, useId } from "react";

/**
 * Die Grenzen des Servers für ein neues Passwort (@speicherstadt/auth-baseline PASSWORD_MIN,
 * PASSWORD_MAX), schon im Browser geprüft: Ein zu kurzes kostet so keinen der wenigen Versuche je
 * zehn Sekunden. Hier einmal für Anmeldung, Einstellungen und die Seite zum Zurücksetzen.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const inputClass =
  "h-9 max-sm:h-11 min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm outline-none focus:border-[var(--foreground)] aria-invalid:border-red-500";

export type PasswordFieldProps = {
  label: string;
  hint?: string;
  /** Die Fehlermeldung, die zu diesem Feld gehört: Das Feld ist dann ungültig und verweist auf sie. */
  errorId?: string | undefined;
  ref?: Ref<HTMLInputElement>;
} & InputHTMLAttributes<HTMLInputElement>;

/** Ein Passwortfeld mit Label darüber und Hinweis darunter. */
export const PasswordField = ({ label, hint, errorId, ref, ...input }: PasswordFieldProps) => {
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
