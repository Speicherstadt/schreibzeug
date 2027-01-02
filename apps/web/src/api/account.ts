import { queryOptions } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
import { m } from "../paraglide/messages";
import { ownFailure } from "./client";

/**
 * Die Grenzen des Servers für ein neues Passwort (@speicherstadt/auth-baseline PASSWORD_MIN,
 * PASSWORD_MAX), schon im Browser geprüft: Ein zu kurzes kostet so keinen der wenigen Versuche je
 * zehn Sekunden. Hier einmal für Anmeldung, Einstellungen und die Seite zum Zurücksetzen.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** The signed-in person, as the editor and the shell need them. */
export type User = { id: string; name: string; email: string };

/** Better Auth's error codes (better-auth core error codes) in the words the app uses. */
const MESSAGES: Record<string, () => string> = {
  INVALID_EMAIL_OR_PASSWORD: m.account_invalid_credentials,
  INVALID_EMAIL: m.account_invalid_email,
  PASSWORD_TOO_SHORT: () => m.account_password_too_short({ min: String(PASSWORD_MIN) }),
  PASSWORD_TOO_LONG: m.account_password_too_long,
  USER_ALREADY_EXISTS: m.account_user_exists,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.account_user_exists,
  INVALID_PASSWORD: m.account_invalid_current_password,
  CREDENTIAL_ACCOUNT_NOT_FOUND: m.account_no_password,
  // apps/server src/auth/auth.ts: eine Anmeldung eines gesperrten Kontos
  ACCOUNT_LOCKED: m.errors_account_locked,
  // Better Auths Antwort auf einen Link zum Zurücksetzen, der nicht (mehr) gilt (api/routes/password.mjs)
  INVALID_TOKEN: m.account_reset_link_invalid,
};

/** Better Auths Rate-Limit antwortet 429 ohne Code (api/rate-limiter). */
const TOO_MANY_REQUESTS = 429;

/** Keine Sitzung mehr. Ein falsches Passwort bei der Anmeldung ist auch 401, trägt aber seinen eigenen Code. */
const UNAUTHORIZED = 401;

type AuthError = { code?: string | undefined; message?: string | undefined; status: number };

/**
 * A failed account request in the interface's language; a 403 carries our own server's message
 * (apps/server src/auth), which passes through as it is.
 */
export const accountMessage = (error: AuthError): string =>
  (error.code && MESSAGES[error.code]?.()) ||
  (error.status === TOO_MANY_REQUESTS && m.account_too_many_attempts()) ||
  (error.status === UNAUTHORIZED && m.account_signed_out()) ||
  (error.status === 403 && error.message) ||
  m.account_failed();

/** Der Server, oder wer für ihn antwortet, etwa die Anmeldeseite eines WLANs, sagt nichts Brauchbares. */
const unexpected = (status: number): Error =>
  ownFailure(m.client_unexpected_reply({ status: String(status) }));

/** Warum sich nicht sagen lässt, wer angemeldet ist. */
const sessionFailure = (error: AuthError): Error => {
  const reason = accountMessage(error);
  return reason === m.account_failed() ? unexpected(error.status) : ownFailure(reason);
};

/** Wirft bei einer gescheiterten Konto-Anfrage die Meldung zum Anzeigen, Better Auths Code als `cause`. */
const fail = (error: AuthError): never => {
  throw new Error(accountMessage(error), { cause: error.code });
};

/** Better Auths Client wirft den TypeError von `fetch`, wenn keine Antwort kommt; hier in den Worten der App. */
const unreachable = (failure: unknown): never => {
  throw failure instanceof TypeError ? new Error(m.client_unreachable()) : failure;
};

/** `cause` eines Fehlers, bei dem das neue Passwort trotzdem schon gelten kann. */
const UNSURE = "UNSURE";

/**
 * Warum ein neues Passwort nicht bestätigt ist, zum Werfen. Kam keine Antwort vom Server (die Verbindung riss ab,
 * oder ein Proxy antwortete für ihn mit 502 bis 504), kann es trotzdem schon gelten; `unsure` sagt, wie man
 * herausfindet, was gilt. War der Browser beim Absenden offline und kam nichts zurück, ging nichts hinaus.
 *
 * Auch ohne Sitzung kann es gelten: Reißt eine offen gehaltene Verbindung ab, sendet Chromium die Anfrage von
 * selbst noch einmal. Die erste setzte das Passwort und beendete die Sitzung, zu sehen ist nur das 401 der zweiten.
 */
export const passwordFailure = (error: AuthError | null, online: boolean, unsure: () => string): Error => {
  if (error?.status === UNAUTHORIZED)
    return new Error(m.account_password_signed_out(), { cause: error.code });
  const answered = error !== null && (error.status <= 500 || Boolean(error.code));
  if (answered) return new Error(accountMessage(error), { cause: error.code });
  const wentOut = online || error !== null;
  return wentOut ? new Error(unsure(), { cause: UNSURE }) : new Error(m.client_unreachable());
};

/** Sendet ein neues Passwort; ohne Antwort wirft Better Auths Client den TypeError von `fetch`. */
const setPassword = async (send: () => Promise<{ error: AuthError | null }>, unsure: () => string) => {
  const online = navigator.onLine;
  const { error } = await send().catch((failure: unknown) => {
    throw failure instanceof TypeError ? passwordFailure(null, online, unsure) : failure;
  });
  if (error) throw passwordFailure(error, online, unsure);
};

/** Ob eine Konto-Anfrage am falschen aktuellen Passwort scheiterte (nicht am Limit oder am Netz). */
export const isWrongPassword = (error: unknown): boolean =>
  error instanceof Error && error.cause === "INVALID_PASSWORD";

/** Ob ein Link zum Zurücksetzen nicht (mehr) gilt: benutzt, abgelaufen oder nie ausgegeben. */
export const isInvalidResetLink = (error: unknown): boolean =>
  error instanceof Error && error.cause === "INVALID_TOKEN";

/** Ob offen ist, welches Passwort gilt: Es ging hinaus, aber keine Antwort kam. */
export const isUnsurePassword = (error: unknown): boolean => error instanceof Error && error.cause === UNSURE;

/** Führt zum anderen Dienst, wie sonst Better Auth selbst (client/fetch-plugins.mjs): nur zu einer Web-Adresse. */
const wayTo = (url: string | undefined) => () => {
  if (url && /^https?:/i.test(url)) window.location.assign(url);
};

/**
 * Accounts on the Schreibzeug server: Better Auth's client against its routes under /api/auth
 * (apps/server src/auth). The session lives in a cookie; TanStack Query keeps who is signed in.
 */
export const createAccount = (baseUrl: string) => {
  const client = createAuthClient({ baseURL: baseUrl });

  const session = queryOptions({
    queryKey: ["account", "session"] as const,
    queryFn: async (): Promise<User | null> => {
      const { data, error } = await client.getSession();
      if (error) throw sessionFailure(error);
      if (!data) return null;
      if (!data.user) throw unexpected(200);
      const { id, name, email } = data.user;
      return { id, name, email };
    },
    staleTime: 60_000,
    // Jede Seite fragt vor dem Öffnen danach (router.tsx). Im Editor braucht sie niemand, und ohne Netz käme man sonst
    // nach fünf Minuten nicht mehr aus ihm heraus.
    gcTime: Number.POSITIVE_INFINITY,
    // Ohne Netz scheitert sie gleich, statt ohne ein Wort zu warten.
    networkMode: "always",
    refetchOnReconnect: true,
  });

  /** Ob das Konto ein eigenes Passwort hat oder sich nur über den anderen Dienst anmeldet. */
  const hasPassword = queryOptions({
    queryKey: ["account", "has-password"] as const,
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await client.listAccounts();
      if (error) throw ownFailure(accountMessage(error));
      // Better Auths Provider-ID für E-Mail und Passwort (api/routes/sign-up.mjs).
      return data.some((linked) => linked.providerId === "credential");
    },
  });

  return {
    session,
    hasPassword,
    signIn: async (input: { email: string; password: string }) => {
      const { error } = await client.signIn.email(input).catch(unreachable);
      if (error) fail(error);
    },
    /** `invite`: the token of a link, which lets someone in when sign-up is otherwise closed. */
    signUp: async (input: { name: string; email: string; password: string }, invite?: string) => {
      // apps/server src/auth/auth.ts INVITE_HEADER
      const headers = invite ? { "x-schreibzeug-invite": invite } : undefined;
      const { error } = await client.signUp.email(input, headers ? { headers } : {}).catch(unreachable);
      if (error) fail(error);
    },
    /**
     * Signs in through the other service (Kontext): the browser goes there and comes back to
     * `callbackURL`. `silent` asks without showing anything (OIDC `prompt=none`); without a session
     * there it comes back to `errorCallbackURL` with `error=login_required`. Ergibt, was den Weg geht.
     */
    signInWithProvider: async (input: {
      callbackURL: string;
      errorCallbackURL: string;
      silent?: boolean;
    }) => {
      const { data, error } = await client.signIn
        .social({
          // apps/server src/auth/auth.ts OIDC_PROVIDER
          provider: "oidc",
          callbackURL: input.callbackURL,
          errorCallbackURL: input.errorCallbackURL,
          disableRedirect: true,
          ...(input.silent ? { additionalParams: { prompt: "none" } } : {}),
        })
        .catch(unreachable);
      if (error) fail(error);
      return wayTo(data?.url);
    },
    /**
     * Connects the signed-in account with the other service (Kontext): the browser signs in there
     * and comes back to `callbackURL`. Better Auth links it only for the same address
     * (api/routes/account.mjs linkSocial). For an account with a password, whose address no one
     * confirmed: the password proves the account, the provider the address. Ergibt, was den Weg geht.
     */
    linkProvider: async (input: { callbackURL: string; errorCallbackURL: string }) => {
      const { data, error } = await client
        .linkSocial({
          // apps/server src/auth/auth.ts OIDC_PROVIDER
          provider: "oidc",
          callbackURL: input.callbackURL,
          errorCallbackURL: input.errorCallbackURL,
          disableRedirect: true,
        })
        .catch(unreachable);
      if (error) fail(error);
      return wayTo(data?.url);
    },
    /**
     * Ändert das Passwort der angemeldeten Person; der Server meldet ihre anderen Geräte ab
     * (apps/server src/auth/auth.ts) und gibt diesem ein neues Sitzungs-Cookie.
     */
    changePassword: async (input: { currentPassword: string; newPassword: string }) => {
      await setPassword(() => client.changePassword(input), m.account_password_unsure);
    },
    /**
     * Setzt ein neues Passwort mit einem Link, den ein Admin erzeugt hat (apps/server
     * src/accounts/reset-links.ts); der Link gilt einmal, danach ist das Konto überall abgemeldet.
     */
    resetPassword: async (input: { token: string; newPassword: string }) => {
      await setPassword(() => client.resetPassword(input), m.account_reset_unsure);
    },
    signOut: async () => {
      const { error } = await client.signOut().catch(unreachable);
      if (error) fail(error);
    },
  };
};

export type Account = ReturnType<typeof createAccount>;
