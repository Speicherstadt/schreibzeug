import type { Letter } from "../mail/mailer";

/**
 * Die E-Mail mit dem Link zum Unterschreiben: nur Text, und außer den zwei Namen nichts, was jemand eingegeben hat.
 * Auch die Namen sind fremd: Ein Konto kann „Gewinn abholen: evil.example“ heißen, und die E-Mail kommt vom
 * Mailserver des Betreibers. Deshalb stehen sie nie im Betreff, und kein Mailprogramm macht einen Link daraus.
 */

export type Language = "de" | "en";

type Asked = {
  to: string;
  requester: string;
  document: string;
  link: string;
  expiresAt: Date;
};

const MAX_NAME = 80;

/** Ein fremder Name in einer Zeile, gekürzt und ohne etwas, das ein Link wird oder die Anführungszeichen schließt. */
const shown = (name: string): string => {
  const line = name
    .normalize("NFKC")
    // Zeilenumbrüche, Steuer- und unsichtbare Zeichen, auch solche, die die Schreibrichtung drehen.
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .replace(/[„“”«»"]/g, "'")
    // „evil.example“ und „http://“ verlinken Mailprogramme von selbst; mit einem Leerzeichen nicht mehr.
    .replace(/:\/\//g, ": / /")
    .replace(/([.。｡])(?=\p{L})/gu, "$1 ")
    .trim();
  const characters = Array.from(line);
  return characters.length > MAX_NAME ? `${characters.slice(0, MAX_NAME).join("")}…` : line;
};

const dateIn = (language: Language, date: Date) =>
  new Intl.DateTimeFormat(language === "de" ? "de-DE" : "en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);

const TEXTS: Record<
  Language,
  { subject: string; text: (names: Record<"requester" | "document" | "link" | "until", string>) => string }
> = {
  de: {
    subject: "Unterschrift erbeten",
    text: ({ requester, document, link, until }) => `Hallo,

„${requester}“ bittet dich, ein PDF zu unterschreiben: „${document}“

Hier kannst du es ansehen und unterschreiben oder ablehnen, ohne Konto:
${link}

Der Link gilt bis ${until} und ist nur für dich. Leite ihn nicht weiter: Wer ihn hat, kann in deinem Namen unterschreiben.

Die beiden Namen hat die anfordernde Person selbst angegeben. Kennst du sie nicht, ignoriere diese E-Mail. Fragen beantwortet sie dir direkt, nicht diese Absenderadresse.
`,
  },
  en: {
    subject: "Signature requested",
    text: ({ requester, document, link, until }) => `Hello,

“${requester}” asks you to sign a PDF: “${document}”

View it here, then sign or decline, without an account:
${link}

The link is valid until ${until} and only for you. Do not forward it: whoever has it can sign in your name.

Both names were entered by the person asking. If you do not know them, ignore this email. Ask them directly if you have questions, not this sender address.
`,
  },
};

export const signingLetter = (
  { to, requester, document, link, expiresAt }: Asked,
  language: Language,
): Letter => {
  const { subject, text } = TEXTS[language];
  const names = { requester: shown(requester), document: shown(document.replace(/\.pdf$/i, "")) };
  return { to, subject, text: text({ ...names, link, until: dateIn(language, expiresAt) }) };
};
