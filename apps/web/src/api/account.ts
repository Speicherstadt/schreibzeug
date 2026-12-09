import { queryOptions } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
import { m } from "../paraglide/messages";

/** The signed-in person, as the editor and the shell need them. */
export type User = { id: string; name: string; email: string };

/** Better Auth's error codes (better-auth core error codes) in the words the app uses. */
const MESSAGES: Record<string, () => string> = {
  INVALID_EMAIL_OR_PASSWORD: m.account_invalid_credentials,
  INVALID_EMAIL: m.account_invalid_email,
  PASSWORD_TOO_SHORT: m.account_password_too_short,
  PASSWORD_TOO_LONG: m.account_password_too_long,
  USER_ALREADY_EXISTS: m.account_user_exists,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.account_user_exists,
  INVALID_PASSWORD: m.account_invalid_current_password,
  CREDENTIAL_ACCOUNT_NOT_FOUND: m.account_no_password,
};

/** Better Auth's rate limit answers 429 without a code (api/rate-limiter). */
const TOO_MANY_REQUESTS = 429;

type AuthError = { code?: string | undefined; message?: string | undefined; status: number };

/**
 * A failed account request in the interface's language; a 403 carries our own server's message
 * (apps/server src/auth), which passes through as it is.
 */
export const accountMessage = (error: AuthError): string =>
  (error.code && MESSAGES[error.code]?.()) ||
  (error.status === TOO_MANY_REQUESTS && m.account_too_many_attempts()) ||
  (error.status === 403 && error.message) ||
  m.account_failed();

/** Thrown for a failed account request, with the message to show. */
const fail = (error: AuthError): never => {
  throw new Error(accountMessage(error));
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
      if (error) throw new Error(accountMessage(error));
      if (!data) return null;
      const { id, name, email } = data.user;
      return { id, name, email };
    },
    staleTime: 60_000,
  });

  /** Whether the account has a password of its own, or signs in only through the other service. */
  const hasPassword = queryOptions({
    queryKey: ["account", "has-password"] as const,
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await client.listAccounts();
      if (error) throw new Error(accountMessage(error));
      // Better Auth's provider id for email and password (api/routes/sign-up.mjs).
      return data.some((linked) => linked.providerId === "credential");
    },
  });

  return {
    session,
    hasPassword,
    signIn: async (input: { email: string; password: string }) => {
      const { error } = await client.signIn.email(input);
      if (error) fail(error);
    },
    /** `invite`: the token of a link, which lets someone in when sign-up is otherwise closed. */
    signUp: async (input: { name: string; email: string; password: string }, invite?: string) => {
      // apps/server src/auth/auth.ts INVITE_HEADER
      const headers = invite ? { "x-schreibzeug-invite": invite } : undefined;
      const { error } = await client.signUp.email(input, headers ? { headers } : {});
      if (error) fail(error);
    },
    /**
     * Signs in through the other service (Kontext): the browser goes there and comes back to
     * `callbackURL`. `silent` asks without showing anything (OIDC `prompt=none`); without a session
     * there it comes back to `errorCallbackURL` with `error=login_required`.
     */
    signInWithProvider: async (input: {
      callbackURL: string;
      errorCallbackURL: string;
      silent?: boolean;
    }) => {
      const { error } = await client.signIn.social({
        // apps/server src/auth/auth.ts OIDC_PROVIDER
        provider: "oidc",
        callbackURL: input.callbackURL,
        errorCallbackURL: input.errorCallbackURL,
        ...(input.silent ? { additionalParams: { prompt: "none" } } : {}),
      });
      if (error) fail(error);
    },
    /**
     * Connects the signed-in account with the other service (Kontext): the browser signs in there
     * and comes back to `callbackURL`. Better Auth links it only for the same address
     * (api/routes/account.mjs linkSocial). For an account with a password, whose address no one
     * confirmed: the password proves the account, the provider the address.
     */
    linkProvider: async (input: { callbackURL: string; errorCallbackURL: string }) => {
      const { error } = await client.linkSocial({
        // apps/server src/auth/auth.ts OIDC_PROVIDER
        provider: "oidc",
        callbackURL: input.callbackURL,
        errorCallbackURL: input.errorCallbackURL,
      });
      if (error) fail(error);
    },
    /**
     * Changes the signed-in person's password; the server signs out their other devices
     * (apps/server src/auth/auth.ts) and answers this one with a new session cookie.
     */
    changePassword: async (input: { currentPassword: string; newPassword: string }) => {
      const { error } = await client.changePassword({ ...input, revokeOtherSessions: true });
      if (error) fail(error);
    },
    signOut: async () => {
      const { error } = await client.signOut();
      if (error) fail(error);
    },
  };
};

export type Account = ReturnType<typeof createAccount>;
