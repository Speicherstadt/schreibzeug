import { type Ref, useId } from "react";
import { Input, type InputProps } from "../ui/input";

export type PasswordFieldProps = {
  label: string;
  hint?: string;
  /** Die Fehlermeldung, die zu diesem Feld gehört: Das Feld ist dann ungültig und verweist auf sie. */
  errorId?: string | undefined;
  ref?: Ref<HTMLInputElement>;
} & InputProps;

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
      <Input
        ref={ref}
        id={id}
        type="password"
        required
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
