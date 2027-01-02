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

/**
 * Warum es nicht ging, fürs Log. Ein Mailserver kann in seiner Antwort wiederholen, was er bekam: Adresse, Passwort
 * oder den Link, auch ohne „https://“. Erst ersetzen, dann kürzen (`errorText`): Sonst bliebe ein Anfang stehen.
 */
const reasonOf = (error: unknown, { to, text }: Letter, password: string | undefined): string => {
  const links = text.match(/https?:\/\/\S+/g) ?? [];
  const tokens = links.map((link) => link.slice(link.lastIndexOf("/") + 1));
  const message = error instanceof Error ? error.message : String(error);
  return errorText(
    [...links, ...tokens, to, password].reduce<string>(
      (said, secret) => (secret ? said.replaceAll(secret, "…") : said),
      message,
    ),
  );
};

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
  return async (letter) => {
    const transport = nodemailer.createTransport(options);
    const signal = AbortSignal.timeout(totalMs);
    try {
      await transport.sendMail({
        from,
        // Als Objekt: nodemailer liest daraus keine Liste von Adressen.
        to: { name: "", address: letter.to },
        subject: letter.subject,
        text: letter.text,
        xMailer: false,
        headers: { "Auto-Submitted": "auto-generated" },
        // Schließt die Verbindung: Was als gescheitert gilt, geht nicht doch noch hinaus.
        signal,
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        reason: signal.aborted ? "The mail server took too long." : reasonOf(error, letter, access.password),
      };
    } finally {
      transport.close();
    }
  };
};
