import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { isInvalidResetLink, isUnsurePassword, PASSWORD_MAX, PASSWORD_MIN } from "../api/account";
import { m } from "../paraglide/messages";
import { Button, buttonClass } from "../ui/button";
import { usePageTitle } from "../ui/document-title";
import { Brand } from "./brand";
import { useAccount } from "./context";
import { PasswordField } from "./password-field";

const ToLogin = ({ variant = "primary" }: { variant?: "primary" | "outline" }) => (
  <Link to="/login" className={`${buttonClass(variant)} self-start no-underline max-sm:h-11`}>
    {m.reset_page_to_login()}
  </Link>
);

/** Was am Formular nicht stimmt, bevor es zum Server geht, und an welchem Feld. */
type Problem = { field: "next" | "repeat"; text: string } | null;

const problemOf = (next: string, repeat: string): Problem => {
  if (next.length < PASSWORD_MIN)
    return { field: "next", text: m.account_password_too_short({ min: String(PASSWORD_MIN) }) };
  if (next !== repeat) return { field: "repeat", text: m.password_section_mismatch() };
  return null;
};

/** Danach: die Bestätigung mit dem Fokus, damit ein Screenreader sie sagt, und der Weg zur Anmeldung. */
const Done = () => {
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => status.current?.focus(), []);
  return (
    <div className="flex flex-col gap-3">
      <p ref={status} role="status" tabIndex={-1} className="m-0 text-sm outline-none">
        {m.reset_page_done()}
      </p>
      <ToLogin />
    </div>
  );
};

/**
 * Die Seite, die ein Link zum Zurücksetzen öffnet (#153): Ein Admin hat ihn erzeugt und selbst
 * weitergegeben. Ohne Anmeldung; der Link gilt einmal, danach ist das Konto überall abgemeldet
 * (apps/server src/accounts/reset-links.ts). Die Länge prüft die Seite selbst (`noValidate`), damit
 * die Meldung in der Sprache der Oberfläche am Feld steht und nicht in der des Browsers.
 */
export const ResetPage = ({ token }: { token: string }) => {
  usePageTitle(m.reset_page_title());
  const account = useAccount();
  const errorId = useId();
  const nextRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState({ next: "", repeat: "" });
  const [problem, setProblem] = useState<Problem>(null);
  // Das Passwort vom Abschicken, ohne Netz gleich gescheitert und nach dem Verlassen der Seite vergessen, wie in
  // settings/password-section.tsx.
  const reset = useMutation({
    mutationFn: (newPassword: string) => account.resetPassword({ token, newPassword }),
    networkMode: "always",
    gcTime: 0,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reset.isPending) return;
    const found = problemOf(values.next, values.repeat);
    setProblem(found);
    if (found) {
      reset.reset();
      (found.field === "next" ? nextRef : repeatRef).current?.focus();
      return;
    }
    reset.mutate(values.next);
  };
  const edit = (key: "next" | "repeat") => (event: { target: { value: string } }) => {
    setValues((before) => ({ ...before, [key]: event.target.value }));
    setProblem(null);
  };
  const error = problem?.text ?? (reset.isError ? reset.error.message : null);
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{m.reset_page_title()}</h1>
          {!reset.isSuccess && (
            <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.reset_page_hint()}</p>
          )}
        </div>
        {reset.isSuccess ? (
          <Done />
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-3">
            <PasswordField
              ref={nextRef}
              label={m.password_section_new()}
              hint={m.password_section_new_hint({ min: String(PASSWORD_MIN) })}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX}
              value={values.next}
              onChange={edit("next")}
              errorId={problem?.field === "next" ? errorId : undefined}
            />
            <PasswordField
              ref={repeatRef}
              label={m.password_section_repeat()}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX}
              value={values.repeat}
              onChange={edit("repeat")}
              errorId={problem?.field === "repeat" ? errorId : undefined}
            />
            <Button
              type="submit"
              variant="primary"
              className="self-start max-sm:h-11"
              aria-disabled={reset.isPending || undefined}
            >
              {reset.isPending ? m.reset_page_submitting() : m.reset_page_submit()}
            </Button>
            {error && (
              <p id={errorId} role="alert" className="m-0 text-sm text-[var(--danger)]">
                {error}
              </p>
            )}
            {isInvalidResetLink(reset.error) && <ToLogin />}
            {/* Kein zweiter Hauptknopf: Ob das neue Passwort gilt, zeigt sich erst bei der Anmeldung. */}
            {isUnsurePassword(reset.error) && <ToLogin variant="outline" />}
          </form>
        )}
      </div>
    </main>
  );
};
