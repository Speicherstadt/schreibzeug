import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";
import { PASSWORD_MAX, PASSWORD_MIN } from "../api/account";
import { useFiles } from "../api/context";
import { textDrafts } from "../lib/text-drafts";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { usePageTitle } from "../ui/document-title";
import { Input, type InputProps } from "../ui/input";
import { Brand } from "./brand";
import { useAccount } from "./context";

export type Mode = "signIn" | "signUp";

export type LoginPageProps = {
  /** Where to go afterwards, a path in the app. */
  redirect: string | undefined;
  /** The token of a link someone came with: it lets them create an account when sign-up is closed. */
  invite?: string | undefined;
  mode?: Mode | undefined;
  /**
   * The sign-in through the provider found an account with a password for the address: signing in
   * with the password connects the provider to it right after.
   */
  linkProvider?: boolean | undefined;
  /**
   * Die Anmeldung über den Anbieter scheiterte an der Sperre des Kontos: Better Auth kommt mit
   * `error=ACCOUNT_LOCKED` zurück (api/routes/callback.mjs, apps/server src/auth/auth.ts).
   */
  locked?: boolean | undefined;
};

const Field = ({ label, ...input }: { label: string } & InputProps) => (
  <label className="flex flex-col gap-1.5 text-sm">
    <span className="font-medium">{label}</span>
    <Input required {...input} />
  </label>
);

const NOTE = "m-0 rounded-md border border-[var(--border)] p-3 text-sm";

/**
 * Was vor dem Anmelden zu wissen ist: dass ungespeicherter Text wartet (lib/text-drafts.ts), und mit `provider`,
 * dass es das Konto mit Passwort schon gibt. Immer da, auch leer: Der Text kommt erst dazu, wenn der Editor zu ist,
 * und ein Screenreader sagt ihn dann an. Ohne Dateinamen, weil ihn hier auch lesen kann, wer nicht angemeldet ist.
 */
const Notes = ({ provider }: { provider: string | undefined }) => {
  const isTextWaiting = useSyncExternalStore(textDrafts.subscribe, textDrafts.isInWindow);
  return (
    <div role="status" className="flex flex-col gap-3 empty:sr-only">
      {isTextWaiting && <p className={NOTE}>{m.login_page_waiting_text()}</p>}
      {provider && <p className={NOTE}>{m.login_page_link_provider({ provider })}</p>}
    </div>
  );
};

/** "Anmelden mit Kontext": the way in with the company account, when the server has it. */
const ProviderSignIn = ({ name, redirect }: { name: string; redirect: string | undefined }) => {
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = redirect?.startsWith("/") ? redirect : "/";
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await textDrafts.across(() =>
        account.signInWithProvider({
          callbackURL: target,
          errorCallbackURL: `/login?redirect=${encodeURIComponent(target)}`,
        }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <Button busy={busy} onClick={() => void signIn()}>
        {m.login_page_sign_in_with({ name })}
      </Button>
      {error && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <p className="m-0 flex items-center gap-3 text-xs text-[var(--muted-foreground)]">
        <span className="h-px flex-1 bg-[var(--border)]" />
        {m.login_page_or_email()}
        <span className="h-px flex-1 bg-[var(--border)]" />
      </p>
    </div>
  );
};

/**
 * Signing in and creating an account on one page. After either, the session is read again and
 * the person lands where they wanted to go.
 */
export const LoginPage = ({
  redirect,
  invite,
  mode: initialMode = "signIn",
  linkProvider = false,
  locked = false,
}: LoginPageProps) => {
  const account = useAccount();
  const { info } = useFiles();
  const provider = info.mode === "server" ? info.oidc : undefined;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [error, setError] = useState<string | null>(locked ? m.errors_account_locked() : null);
  const [busy, setBusy] = useState(false);
  const connect = Boolean(provider && linkProvider) && mode === "signIn";

  const submit = async (form: FormData) => {
    const field = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signIn")
        await account.signIn({ email: field("email"), password: String(form.get("password")) });
      else
        await account.signUp(
          { name: field("name"), email: field("email"), password: String(form.get("password")) },
          invite,
        );
      const target = redirect?.startsWith("/") ? redirect : "/";
      if (connect) {
        return await textDrafts.across(() =>
          account.linkProvider({
            callbackURL: target,
            errorCallbackURL: `/login?redirect=${encodeURIComponent(target)}`,
          }),
        );
      }
      // Everything the ended session loaded or still asks for: someone else may sign in now, and its late
      // 401 would open the sign-in again (main.tsx). Removing a query cancels it too;
      // eine Änderung läuft weiter, main.tsx übergeht dann ihr 401.
      queryClient.clear();
      await navigate({ to: target });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  const signingUp = mode === "signUp";
  const title = signingUp ? m.login_page_sign_up() : m.login_page_sign_in();
  usePageTitle(title);
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{title}</h1>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">
            {signingUp ? m.login_page_sign_up_hint() : m.login_page_sign_in_hint()}
          </p>
        </div>
        <Notes provider={connect ? provider?.name : undefined} />
        {provider && !connect && !signingUp && <ProviderSignIn name={provider.name} redirect={redirect} />}
        <form
          key={mode}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(new FormData(event.currentTarget));
          }}
        >
          {signingUp && <Field label={m.login_page_name()} name="name" autoComplete="name" />}
          <Field label={m.login_page_email()} name="email" type="email" autoComplete="email" />
          <Field
            label={m.login_page_password()}
            name="password"
            type="password"
            minLength={signingUp ? PASSWORD_MIN : undefined}
            maxLength={signingUp ? PASSWORD_MAX : undefined}
            autoComplete={signingUp ? "new-password" : "current-password"}
          />
          {error && (
            <p role="alert" className="m-0 text-sm text-[var(--danger)]">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" busy={busy}>
            {signingUp ? m.login_page_sign_up() : m.login_page_sign_in()}
          </Button>
        </form>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">
          {signingUp ? m.login_page_have_account() : m.login_page_no_account()}{" "}
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--foreground)] underline"
            onClick={() => {
              setMode(signingUp ? "signIn" : "signUp");
              setError(null);
            }}
          >
            {signingUp ? m.login_page_sign_in() : m.login_page_sign_up()}
          </button>
        </p>
      </div>
    </main>
  );
};
