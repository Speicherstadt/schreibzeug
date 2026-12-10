import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useId, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, buttonClass } from "../ui/button";
import { Brand } from "./brand";
import { useAccount } from "./context";
import { PASSWORD_MAX, PASSWORD_MIN, PasswordField } from "./password-field";

/**
 * Die Seite, die ein Link zum Zurücksetzen öffnet (#153): Ein Admin hat ihn erzeugt und selbst
 * weitergegeben. Ohne Anmeldung; der Link gilt einmal, danach ist das Konto überall abgemeldet
 * (apps/server src/accounts/reset-links.ts).
 */
export const ResetPage = ({ token }: { token: string }) => {
  const account = useAccount();
  const errorId = useId();
  const repeatRef = useRef<HTMLInputElement>(null);
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({ mutationFn: () => account.resetPassword({ token, newPassword: next }) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reset.isPending) return;
    const differ = next !== repeat;
    setMismatch(differ);
    if (differ) {
      repeatRef.current?.focus();
      return;
    }
    reset.mutate();
  };
  const error = mismatch ? m.password_section_mismatch() : reset.isError ? reset.error.message : null;
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{m.reset_page_title()}</h1>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.reset_page_hint()}</p>
        </div>
        {reset.isSuccess ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="m-0 text-sm">
              {m.reset_page_done()}
            </p>
            <Link to="/login" className={`${buttonClass("primary")} self-start no-underline`}>
              {m.reset_page_to_login()}
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <PasswordField
              label={m.password_section_new()}
              hint={m.password_section_new_hint({ min: String(PASSWORD_MIN) })}
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={next}
              onChange={(event) => {
                setNext(event.target.value);
                setMismatch(false);
              }}
            />
            <PasswordField
              ref={repeatRef}
              label={m.password_section_repeat()}
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={repeat}
              onChange={(event) => {
                setRepeat(event.target.value);
                setMismatch(false);
              }}
              errorId={mismatch ? errorId : undefined}
            />
            <Button
              type="submit"
              variant="primary"
              className="self-start max-sm:h-11"
              aria-disabled={reset.isPending || undefined}
            >
              {m.reset_page_submit()}
            </Button>
            {error && (
              <p id={errorId} role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </form>
        )}
      </div>
    </main>
  );
};
