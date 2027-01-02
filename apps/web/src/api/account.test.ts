import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { accountMessage, createAccount, isUnsurePassword, isWrongPassword, passwordFailure } from "./account";

describe("accountMessage", () => {
  it("says what went wrong with a password change in the interface's words", () => {
    expect(accountMessage({ code: "INVALID_PASSWORD", status: 400 })).toBe(
      "Das aktuelle Passwort stimmt nicht.",
    );
    expect(accountMessage({ code: "PASSWORD_TOO_SHORT", status: 400 })).toBe(
      "Das Passwort braucht mindestens 12 Zeichen.",
    );
    expect(accountMessage({ code: "CREDENTIAL_ACCOUNT_NOT_FOUND", status: 400 })).toBe(
      "Dieses Konto hat kein Passwort.",
    );
  });

  it("asks to wait after too many tries, whatever Better Auth's message says", () => {
    expect(accountMessage({ message: "Too many requests. Please try again later.", status: 429 })).toBe(
      "Zu viele Versuche. Bitte warte einen Moment.",
    );
  });

  it("asks to sign in again when the session is gone, not when the sign-in itself was wrong", () => {
    expect(accountMessage({ code: "UNAUTHORIZED", status: 401 })).toBe(
      "Du bist nicht mehr angemeldet. Bitte melde dich neu an.",
    );
    expect(accountMessage({ code: "INVALID_EMAIL_OR_PASSWORD", status: 401 })).not.toContain("angemeldet");
  });

  it("keeps the general message for anything else", () => {
    expect(accountMessage({ code: "SOMETHING_NEW", status: 400 })).toBe(
      "Das hat nicht geklappt. Bitte versuche es noch einmal.",
    );
  });
});

describe("createAccount", () => {
  it("does not take the sign-in page of a wireless network for an answer about the session", async () => {
    const html = new Response("<html>WLAN</html>", { headers: { "content-type": "text/html" } });
    vi.stubGlobal("fetch", () => Promise.resolve(html));
    const { session } = createAccount("https://example.org");
    await expect(new QueryClient().fetchQuery(session)).rejects.toThrow(
      "Der Server antwortet nicht wie erwartet (HTTP 200).",
    );
    vi.unstubAllGlobals();
  });

  it("says in the words of the app that no answer came, whatever way someone signs in", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    const account = createAccount("https://example.org");
    const back = { callbackURL: "/", errorCallbackURL: "/login" };
    for (const attempt of [
      () => account.signIn({ email: "anna@example.org", password: "geheim-genug" }),
      () => account.signUp({ name: "Anna", email: "anna@example.org", password: "geheim-genug" }),
      () => account.signInWithProvider(back),
      () => account.linkProvider(back),
    ])
      await expect(attempt()).rejects.toThrow("Der Server ist nicht erreichbar.");
    vi.unstubAllGlobals();
  });
});

describe("der Weg über den anderen Dienst", () => {
  it("geht erst, wenn man ihn ruft: Die Seite kann vorher noch etwas fragen", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ url: "https://kontext.example/authorize", redirect: false });
    });
    const account = createAccount("https://example.org");
    const back = { callbackURL: "/", errorCallbackURL: "/login" };
    for (const attempt of [account.signInWithProvider, account.linkProvider]) {
      const go = await attempt(back);
      expect(bodies.pop()).toMatchObject({ ...back, disableRedirect: true });
      expect(assign).not.toHaveBeenCalled();
      go();
      expect(assign).toHaveBeenCalledExactlyOnceWith("https://kontext.example/authorize");
      assign.mockClear();
    }
    vi.unstubAllGlobals();
  });
});

describe("passwordFailure", () => {
  const failure = (error: Parameters<typeof passwordFailure>[0], online = true) =>
    passwordFailure(error, online, () => "Vielleicht gilt es schon.");

  it("does not claim that nothing happened when no answer came", () => {
    for (const error of [null, { status: 502 }, { status: 504 }]) {
      expect(failure(error).message).toBe("Vielleicht gilt es schon.");
      expect(isUnsurePassword(failure(error))).toBe(true);
    }
  });

  it("says that the server cannot be reached when nothing went out", () => {
    expect(failure(null, false).message).toBe("Der Server ist nicht erreichbar.");
    expect(isUnsurePassword(failure(null, false))).toBe(false);
  });

  it("knows from the answer of a proxy that the request went out, even if the browser called itself offline", () => {
    expect(isUnsurePassword(failure({ status: 504 }, false))).toBe(true);
  });

  it("says that the new password may hold when the session is gone", () => {
    expect(failure({ code: "UNAUTHORIZED", status: 401 }).message).toBe(
      "Du bist nicht mehr angemeldet. Vielleicht gilt das neue Passwort schon: Melde dich damit an, sonst mit dem alten.",
    );
  });

  it("keeps what the server itself answers", () => {
    const wrong = { code: "INVALID_PASSWORD", status: 400 };
    for (const online of [true, false]) {
      expect(failure(wrong, online).message).toBe("Das aktuelle Passwort stimmt nicht.");
      expect(isWrongPassword(failure(wrong, online))).toBe(true);
    }
    expect(failure({ status: 500 }).message).toBe("Das hat nicht geklappt. Bitte versuche es noch einmal.");
  });
});

describe("isWrongPassword", () => {
  it("tells a wrong current password from other failures of an account request", () => {
    expect(isWrongPassword(new Error("x", { cause: "INVALID_PASSWORD" }))).toBe(true);
    expect(isWrongPassword(new Error("x", { cause: "PASSWORD_TOO_SHORT" }))).toBe(false);
    expect(isWrongPassword(new Error("x"))).toBe(false);
    expect(isWrongPassword(null)).toBe(false);
  });
});
