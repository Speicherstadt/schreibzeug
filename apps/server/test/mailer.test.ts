import { afterEach, describe, expect, it, vi } from "vitest";
import { readConfig } from "../src/config";
import { createMailer } from "../src/mail/mailer";
import { MAIL_CA, MAIL_PASSWORD, MAIL_USER, readMail, startMailServer, startRawServer } from "./mail-server";

const URL_OF_SERVER = "https://office.example.org";
const FROM = "Schreibzeug <noreply@example.org>";
const LETTER = { to: "clara@example.org", subject: "Unterschrift erbeten", text: "Hallo,\n\nGrüße.\n" };

/** Der Mailer, wie main.ts ihn aus diesen Einstellungen baut. */
const mailerFor = (smtpUrl: string, password = MAIL_PASSWORD) => {
  const config = readConfig({
    SCHREIBZEUG_URL: URL_OF_SERVER,
    SCHREIBZEUG_SMTP_URL: smtpUrl,
    SCHREIBZEUG_SMTP_PASSWORD: password,
    SCHREIBZEUG_SMTP_FROM: FROM,
  });
  if (!config.ok || !config.value.mail) throw new Error(config.ok ? "Kein Mailserver." : config.error);
  return createMailer(config.value.mail, { ca: MAIL_CA, connectMs: 500, totalMs: 1_500 });
};
const user = encodeURIComponent(MAIL_USER);

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
});

describe("sending an email", () => {
  it("signs in only after STARTTLS and hands over a plain text mail", async () => {
    const server = await startMailServer();
    stop = server.stop;
    expect(await mailerFor(`smtp://${user}@localhost:${server.port}`)(LETTER)).toEqual({ ok: true });
    expect(server.received).toMatchObject([
      { from: "noreply@example.org", to: ["clara@example.org"], secure: true, user: MAIL_USER },
    ]);
    const mail = readMail(server.received[0]?.raw ?? "");
    expect(mail.header("from")).toBe("Schreibzeug <noreply@example.org>");
    expect(mail.header("to")).toBe("clara@example.org");
    expect(mail.header("subject")).toBe("Unterschrift erbeten");
    expect(mail.header("content-type")).toMatch(/^text\/plain/);
    expect(mail.header("auto-submitted")).toBe("auto-generated");
    expect(mail.text.trim()).toBe("Hallo,\n\nGrüße.");
    // Weder das Programm noch den Namen dieses Rechners.
    expect(mail.headers).not.toMatch(/x-mailer|nodemailer/i);
  });

  it("never sends the password when STARTTLS is missing or fails", async () => {
    for (const offer of [
      "250-mail\r\n250 AUTH PLAIN LOGIN",
      "250-mail\r\n250-STARTTLS\r\n250 AUTH PLAIN LOGIN",
    ]) {
      const server = await startRawServer("220 mail ESMTP", (line) => {
        if (line.startsWith("EHLO")) return offer;
        return line.startsWith("STARTTLS") ? "454 TLS not available" : "250 ok";
      });
      const sent = await mailerFor(`smtp://${user}@localhost:${server.port}`)(LETTER);
      await server.stop();
      expect(sent.ok).toBe(false);
      expect(server.lines.some((line) => /^(AUTH|MAIL|RCPT|DATA)/i.test(line))).toBe(false);
      expect(server.lines.join("\n")).not.toContain(
        Buffer.from(MAIL_PASSWORD).toString("base64").slice(0, 12),
      );
    }
  });

  it("does not talk to a server whose certificate does not fit", async () => {
    const server = await startMailServer();
    stop = server.stop;
    const config = readConfig({
      SCHREIBZEUG_URL: URL_OF_SERVER,
      SCHREIBZEUG_SMTP_URL: `smtp://${user}@localhost:${server.port}`,
      SCHREIBZEUG_SMTP_PASSWORD: MAIL_PASSWORD,
      SCHREIBZEUG_SMTP_FROM: FROM,
    });
    if (!config.ok || !config.value.mail) throw new Error();
    expect((await createMailer(config.value.mail)(LETTER)).ok).toBe(false);
    expect(server.received).toEqual([]);
  });

  it("sends without encryption only where the address says so", async () => {
    const server = await startMailServer({ disabledCommands: ["STARTTLS", "AUTH"], authOptional: true });
    stop = server.stop;
    expect((await mailerFor(`smtp://localhost:${server.port}`, "")(LETTER)).ok).toBe(false);
    expect(server.received).toEqual([]);
    expect(await mailerFor(`smtp://localhost:${server.port}?tls=no`, "")(LETTER)).toEqual({ ok: true });
    expect(server.received).toHaveLength(1);
  });

  it("says why it failed without the address, the text or the password", async () => {
    const server = await startMailServer({
      onRcptTo: ({ address }, _session, done) =>
        done(new Error(`No mailbox ${address} here, ${MAIL_PASSWORD}`)),
    });
    stop = server.stop;
    const at = `smtp://${user}@localhost:${server.port}`;
    const refused = await mailerFor(at)(LETTER);
    expect(refused).toMatchObject({ ok: false, reason: expect.stringContaining("No mailbox") });
    expect(JSON.stringify(refused)).not.toMatch(/clara|geheim/);
    const wrong = await mailerFor(at, "falsches-wort")(LETTER);
    expect(wrong).toMatchObject({ ok: false, reason: expect.stringMatching(/Invalid/) });
    expect(JSON.stringify(wrong)).not.toMatch(/falsches|geheim/);
  });

  it("keeps the link out of the reason, also without its scheme and where the reason is cut", async () => {
    const token = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const text = `Hier:\n${URL_OF_SERVER}/sign/${token}\n`;
    for (const said of [
      `blocked URL ${new URL(URL_OF_SERVER).host}/sign/${token}`,
      `${"x".repeat(240)} ${URL_OF_SERVER}/sign/${token}`,
    ]) {
      const server = await startRawServer("220 mail", (line) =>
        line.startsWith("MAIL") ? `450 ${said}` : "250 ok",
      );
      const sent = await mailerFor(`smtp://localhost:${server.port}?tls=no`, "")({ ...LETTER, text });
      await server.stop();
      expect(sent).toMatchObject({ ok: false, reason: expect.stringContaining("450") });
      expect(JSON.stringify(sent)).not.toContain(token.slice(0, 8));
    }
  });

  it("does not deliver after all once it has given up", async () => {
    const server = await startRawServer("220 mail", (line) => (line.startsWith("RCPT") ? "" : "250 ok"));
    // Er redet weiter, also greift keine Frist für eine stille Verbindung.
    const talking = setInterval(
      () => server.lines.at(-1)?.startsWith("RCPT") && server.say("250-moment"),
      100,
    );
    const sent = await mailerFor(`smtp://localhost:${server.port}?tls=no`, "")(LETTER);
    expect(sent).toEqual({ ok: false, reason: "The mail server took too long." });
    await vi.waitFor(() => expect(server.open()).toBe(0));
    clearInterval(talking);
    await server.stop();
  });

  it("gives up on a server that hangs, also one that keeps talking without getting anywhere", async () => {
    const silent = await startRawServer("", () => "");
    const before = performance.now();
    expect((await mailerFor(`smtp://localhost:${silent.port}?tls=no`, "")(LETTER)).ok).toBe(false);
    await silent.stop();
    const slow = await startRawServer("220 mail ESMTP", (line) =>
      line.startsWith("EHLO") ? "250 mail" : "",
    );
    expect((await mailerFor(`smtp://localhost:${slow.port}?tls=no`, "")(LETTER)).ok).toBe(false);
    await slow.stop();
    expect(performance.now() - before).toBeLessThan(4_000);
  });
});

describe("the settings for email", () => {
  const SET = {
    SCHREIBZEUG_URL: URL_OF_SERVER,
    SCHREIBZEUG_SMTP_URL: "smtp://ich%40example.org@mail.example.org",
    SCHREIBZEUG_SMTP_PASSWORD: "sehr-geheim",
    SCHREIBZEUG_SMTP_FROM: FROM,
  };
  const errorOf = (env: Record<string, string | undefined>) => {
    const config = readConfig(env);
    return config.ok ? "" : config.error;
  };

  it("are off without values, also with the empty ones Compose passes on", () => {
    const empty = { SCHREIBZEUG_SMTP_URL: "", SCHREIBZEUG_SMTP_PASSWORD: "", SCHREIBZEUG_SMTP_FROM: "" };
    for (const env of [{}, empty])
      expect(readConfig(env)).toMatchObject({ ok: true, value: { mail: undefined } });
  });

  it("read server, sign-in and sender", () => {
    expect(readConfig(SET)).toMatchObject({
      ok: true,
      value: {
        mail: {
          access: {
            host: "mail.example.org",
            port: 587,
            security: "starttls",
            user: "ich@example.org",
            password: "sehr-geheim",
          },
          from: { name: "Schreibzeug", address: "noreply@example.org" },
          publicUrl: URL_OF_SERVER,
        },
      },
    });
    expect(readConfig({ ...SET, SCHREIBZEUG_SMTP_FROM: "noreply@example.org" })).toMatchObject({
      value: { mail: { from: { name: "", address: "noreply@example.org" } } },
    });
  });

  it("stop the start when they are half set, and name what is missing but no value", () => {
    for (const [missing, named] of [
      ["SCHREIBZEUG_URL", "SCHREIBZEUG_URL"],
      ["SCHREIBZEUG_SMTP_URL", "SCHREIBZEUG_SMTP_URL"],
      ["SCHREIBZEUG_SMTP_FROM", "SCHREIBZEUG_SMTP_FROM"],
      ["SCHREIBZEUG_SMTP_PASSWORD", "SCHREIBZEUG_SMTP_PASSWORD"],
    ] as const) {
      const error = errorOf({ ...SET, [missing]: undefined });
      expect(error, missing).toContain(named);
      expect(error).not.toMatch(/sehr-geheim|ich%40|ich@/);
    }
  });

  it("refuse what would send the password in the clear, sits in the wrong place or is no address", () => {
    for (const url of [
      "smtp://ich:sehr-geheim@relay.example.net",
      "smtp://ich@relay.example.net?tls=no",
      "smtp://ich@relay.example.net?tls=nein",
      "smtps://ich@relay.example.net?tls=no",
      "https://ich@relay.example.net",
      "smtp://ich@relay.example.net/pfad",
      "smtp://ich@",
      "sehr-geheim",
    ]) {
      const error = errorOf({ ...SET, SCHREIBZEUG_SMTP_URL: url });
      expect(error, url).toContain("SCHREIBZEUG_SMTP_URL");
      expect(error).not.toMatch(/sehr-geheim|ich@|relay\.example/);
    }
    for (const from of [
      "Schreibzeug",
      "a@example.org, b@example.org",
      "Name <a@example.org>\r\nBcc: b@example.org",
    ])
      expect(errorOf({ ...SET, SCHREIBZEUG_SMTP_FROM: from }), from).toContain("SCHREIBZEUG_SMTP_FROM");
    // Ein Passwort ohne Benutzer, und ein Server ohne beides.
    expect(errorOf({ ...SET, SCHREIBZEUG_SMTP_URL: "smtp://mail.example.org" })).toContain(
      "SCHREIBZEUG_SMTP_URL",
    );
    expect(
      readConfig({ ...SET, SCHREIBZEUG_SMTP_URL: "smtp://mail.example.org", SCHREIBZEUG_SMTP_PASSWORD: "" })
        .ok,
    ).toBe(true);
  });
});
