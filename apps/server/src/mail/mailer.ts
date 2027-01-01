import { errorText, smtpOptions } from "@speicherstadt/mail";
import nodemailer from "nodemailer";
import type { MailConfig } from "./env";

/**
 * Übergibt eine E-Mail dem Mailserver des Betreibers. Verschlüsselung ist Pflicht (@speicherstadt/mail
 * `smtpOptions`): Ohne STARTTLS bricht nodemailer vor der Anmeldung ab. `ok` heißt nur, dass der Server sie
 * angenommen hat, nicht, dass sie ankam.
 */

export type Letter = { to: string; subject: string; text: string };
/** `reason` ist fürs Log des Servers, ohne Empfänger, Text und Passwort. */
export type Sent = { ok: true } | { ok: false; reason: string };
export type Mailer = (letter: Letter) => Promise<Sent>;

const CONNECT_MS = 10_000;
/** So lange darf eine E-Mail insgesamt brauchen; ein Server, der nur tröpfelt, hielte sonst alle weiteren auf. */
const TOTAL_MS = 60_000;

type Options = {
  /** Ein weiteres Zertifikat, dem zu trauen ist (Tests). */
  ca?: string;
  connectMs?: number;
  totalMs?: number;
};

/** Ein Mailserver kann in seiner Antwort wiederholen, was er bekam: Adresse, Link oder Passwort. */
const withoutSecrets = (reason: string, secrets: (string | undefined)[]): string =>
  secrets.reduce<string>((text, secret) => (secret ? text.replaceAll(secret, "…") : text), reason);

export const createMailer = (
  { access, from, publicUrl }: MailConfig,
  { ca, connectMs = CONNECT_MS, totalMs = TOTAL_MS }: Options = {},
): Mailer => {
  const options = {
    ...smtpOptions(access, { connectMs, socketMs: totalMs }),
    // Sonst stellte sich nodemailer mit dem Namen dieses Rechners vor.
    name: new URL(publicUrl).hostname,
    disableFileAccess: true,
    disableUrlAccess: true,
    ...(ca ? { tls: { ca } } : {}),
  };
  return async ({ to, subject, text }) => {
    const transport = nodemailer.createTransport(options);
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(() => deadline.reject(new Error("The mail server took too long.")), totalMs);
    try {
      const sending = transport.sendMail({
        from,
        // Als Objekt: nodemailer liest daraus keine Liste von Adressen.
        to: { name: "", address: to },
        subject,
        text,
        xMailer: false,
        headers: { "Auto-Submitted": "auto-generated" },
      });
      await Promise.race([sending, deadline.promise]);
      return { ok: true };
    } catch (error) {
      const links = text.match(/https?:\/\/\S+/g) ?? [];
      return { ok: false, reason: withoutSecrets(errorText(error), [...links, to, access.password]) };
    } finally {
      clearTimeout(timer);
      transport.close();
    }
  };
};
