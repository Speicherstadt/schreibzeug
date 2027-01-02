import type { MailAccess } from "@speicherstadt/mail";
import { smtpAccessFromUrl } from "@speicherstadt/mail/smtp";
import { z } from "zod";

/**
 * Der Zugang zum Mailserver aus der Umgebung (SCHREIBZEUG_SMTP_*): ganz oder gar nicht. Keine Meldung wiederholt
 * einen Wert, denn in der Adresse kann ein Passwort stehen, auch wenn es dort nicht hingehört.
 */

export type MailConfig = {
  access: MailAccess;
  /** Der Absender; `name` ist leer, wenn nur eine Adresse angegeben ist. */
  from: { name: string; address: string };
  /** Die Adresse dieses Servers im Browser (SCHREIBZEUG_URL); nur daraus entstehen die Links in einer E-Mail. */
  publicUrl: string;
};

const unset = (value: unknown) => (value === "" ? undefined : value);

const accessOf = (value: string): MailAccess | null => {
  try {
    const url = new URL(value);
    const access = smtpAccessFromUrl(value);
    const plain = access.security === "none";
    const fits =
      access.host !== "" &&
      url.password === "" &&
      url.search === (plain ? "?tls=no" : "") &&
      url.hash === "" &&
      (url.pathname === "" || url.pathname === "/") &&
      // Ohne Verschlüsselung keine Anmeldung: Das Passwort ginge im Klartext über das Netz.
      !(plain && access.user);
    return fits ? access : null;
  } catch {
    return null;
  }
};

const smtpUrl = z.string().transform((value, context) => {
  const access = accessOf(value);
  if (access) return access;
  context.addIssue({
    code: "custom",
    message:
      "SCHREIBZEUG_SMTP_URL takes an address such as smtps://user@mail.example.org or smtp://user@mail.example.org, without the password; ?tls=no only without a user.",
  });
  return z.NEVER;
});

/** „Name <adresse>“ oder nur die Adresse; mehrere oder ein Zeilenumbruch gehen nicht. */
const sender = z.string().transform((value, context) => {
  const match = /^([^<>\p{Cc}]*)<([^<>]+)>$/u.exec(value.trim());
  const from = { name: match?.[1]?.trim() ?? "", address: match?.[2] ?? value.trim() };
  if (z.email().safeParse(from.address).success) return from;
  context.addIssue({
    code: "custom",
    message: "SCHREIBZEUG_SMTP_FROM takes an address, such as Schreibzeug <noreply@example.org>.",
  });
  return z.NEVER;
});

export const mailEnv = {
  SCHREIBZEUG_SMTP_URL: z.preprocess(unset, smtpUrl.optional()),
  SCHREIBZEUG_SMTP_PASSWORD: z.preprocess(unset, z.string().optional()),
  SCHREIBZEUG_SMTP_FROM: z.preprocess(unset, sender.optional()),
};

type MailEnv = z.infer<z.ZodObject<typeof mailEnv>> & { SCHREIBZEUG_URL: string | undefined };

/** Was zu den Einstellungen noch fehlt; null, wenn sie vollständig oder gar nicht gesetzt sind. */
export const mailGap = (env: MailEnv): string | null => {
  const {
    SCHREIBZEUG_SMTP_URL: access,
    SCHREIBZEUG_SMTP_PASSWORD: password,
    SCHREIBZEUG_SMTP_FROM: from,
  } = env;
  if (!access && !password && !from) return null;
  if (!access || !from) return "Sending email needs both SCHREIBZEUG_SMTP_URL and SCHREIBZEUG_SMTP_FROM.";
  if (Boolean(access.user) !== Boolean(password))
    return "SCHREIBZEUG_SMTP_PASSWORD belongs to the user in SCHREIBZEUG_SMTP_URL: set both, or neither for a server without sign-in.";
  return env.SCHREIBZEUG_URL
    ? null
    : "Sending email needs SCHREIBZEUG_URL, the address people open: the links in the emails start with it.";
};

/** Der Zugang aus Einstellungen ohne Lücke (`mailGap`); undefined, wenn keiner eingetragen ist. */
export const mailConfigOf = (env: MailEnv): MailConfig | undefined => {
  const { SCHREIBZEUG_SMTP_URL: access, SCHREIBZEUG_SMTP_FROM: from, SCHREIBZEUG_URL: publicUrl } = env;
  if (!access || !from || !publicUrl) return undefined;
  const password = env.SCHREIBZEUG_SMTP_PASSWORD;
  return { access: { ...access, ...(password ? { password } : {}) }, from, publicUrl };
};
