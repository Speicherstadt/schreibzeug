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
    // Spitze Klammern auch: Darin entfernt Thunderbird die Leerzeichen wieder (mozTXTToHTMLConv.cpp, `FindURLEnd`).
    .replace(/[„“”«»"<>]/g, "'")
    // „evil.example“, „http://“, „http:“, „www.“ und „@“ verlinken Mailprogramme von selbst; mit einem Leerzeichen
    // dahinter nicht mehr.
    .replace(/:\/\//g, ": / /")
    .replace(/(\p{L}:|www\.|@)(?=\S)/giu, "$1 ")
    .replace(/([.。｡])(?=\p{L})/gu, "$1 ")
    // Android verlinkt auch eine bloße IP-Adresse (android/util/Patterns.java, `WEB_URL_WITHOUT_PROTOCOL`).
    .replace(/\d+(?:\.\d+){3}/g, (address) => address.replaceAll(".", ". "))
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
    text: ({ requester, document, link, until }) => `Guten Tag,

„${requester}“ bittet um eine Unterschrift für das PDF „${document}“.

Ansehen, unterschreiben oder ablehnen, ohne Konto:
${link}

Der Link gilt bis ${until} und ist persönlich. Bitte nicht weiterleiten: Wer ihn hat, kann damit unterschreiben.

Beide Namen stammen von der Person, die um die Unterschrift bittet. Sagen sie nichts, ist die E-Mail wohl ein Irrtum und kann gelöscht werden. Fragen beantwortet diese Person, nicht die Absenderadresse.
`,
  },
  en: {
    subject: "Signature requested",
    text: ({ requester, document, link, until }) => `Hello,

“${requester}” asks for a signature on the PDF “${document}”.

View, sign or decline, without an account:
${link}

The link is valid until ${until} and personal. Please do not forward it: whoever has it can sign with it.

Both names come from the person asking for the signature. If they mean nothing, the email is probably a mistake and can be deleted. That person answers questions, not the sender address.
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
