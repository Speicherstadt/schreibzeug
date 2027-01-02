/**
 * A mail server for the E2E run (apps/server/test/fake-mail-server.ts): the server behind Kontext sends the links to sign
 * through it (kontext-server.ts), and a test reads what arrived over HTTP (sign-mail.spec.ts).
 */
export const E2E_SMTP_PORT = 3600;
export const E2E_MAIL_PORT = 3601;
export const E2E_MAIL_URL = `http://localhost:${E2E_MAIL_PORT}`;

/** An address containing this is refused, as one without a mailbox. */
export const E2E_MAIL_REFUSES = "unbekannt";

/** The letters an address got, oldest first. */
export const lettersTo = async (address: string) =>
  (await (await fetch(`${E2E_MAIL_URL}/letters?to=${encodeURIComponent(address)}`)).json()) as {
    subject: string;
    text: string;
  }[];
