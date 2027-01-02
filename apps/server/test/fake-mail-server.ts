/**
 * A mail server that keeps what it takes in memory and serves it at `/letters?to=<address>`. Without TLS and
 * without sign-in, as on this machine only (`?tls=no`, docs/server-setup.md). Started by e2e/playwright.config.ts,
 * which sets the ports and what an address without a mailbox contains (e2e/mail.ts).
 */
import { readMail, startMailServer } from "./mail-server";

const { E2E_SMTP_PORT, E2E_MAIL_PORT, E2E_MAIL_REFUSES = "" } = process.env;

const { received } = await startMailServer(
  {
    disabledCommands: ["STARTTLS", "AUTH"],
    authOptional: true,
    onRcptTo: ({ address }, _session, done) =>
      address.includes(E2E_MAIL_REFUSES) ? done(new Error("No such mailbox")) : done(),
  },
  Number(E2E_SMTP_PORT),
);

Bun.serve({
  port: Number(E2E_MAIL_PORT),
  fetch: (request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/health") return new Response("ok");
    const letters = received
      .filter(({ to }) => to.includes(searchParams.get("to") ?? ""))
      .map(({ raw }) => readMail(raw))
      .map(({ header, text }) => ({ subject: header("subject"), text }));
    return Response.json(letters);
  },
});
