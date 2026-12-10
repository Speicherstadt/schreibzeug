import { describe, expect, it } from "vitest";
import { accountMessage, isWrongPassword } from "./account";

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

  it("keeps the general message for anything else", () => {
    expect(accountMessage({ code: "SOMETHING_NEW", status: 400 })).toBe(
      "Das hat nicht geklappt. Bitte versuche es noch einmal.",
    );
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
