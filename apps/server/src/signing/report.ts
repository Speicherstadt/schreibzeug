import { hasSignature } from "@schreibzeug/pdf-sign";
import {
  addTextPages,
  loadReportFont,
  makeTextPdf,
  PAGE,
  type StampPage,
  stampTextPages,
  type TextLine,
} from "@schreibzeug/pdf-sign/report";
import type { LoggedEvent } from "./events";

/**
 * Der Prüfbericht am Ende des unterschriebenen PDFs (#81, Schritt 3): Dokument, wer angefordert hat, und
 * das Protokoll mit Zeit, Ereignis und SHA-256, deutsch und englisch, denn wer das PDF liest, ist nicht
 * bekannt. IP-Adressen und E-Mail-Adressen stehen nicht darin: Alle, die das PDF bekommen, läsen sie.
 *
 * Seine Seiten kommen beim Anlegen des Vorgangs ans Ende der eingefrorenen Kopie, vor der ersten Signatur;
 * der Text folgt vor der letzten als Anmerkung (pdf-sign report.ts). Wie viele Seiten er braucht, steht
 * also vorher fest: Gezählt wird mit allem, was noch eintreten kann, und den längsten Namen.
 */

export type Report = {
  document: string;
  requester: string;
  events: Pick<LoggedEvent, "kind" | "at" | "sha256" | "byRequester" | "signerName">[];
  /** Nur im Bericht neben dem PDF: der SHA-256 der fertigen Datei, zu der er gehört. */
  signedSha256?: string;
  /** Ob Schreibzeug Links verschickt hat, auch wenn keine E-Mail angenommen wurde. */
  byMail?: boolean;
};

const MARGIN = 56;
const RIGHT = PAGE.width - MARGIN;
/** Die Spalte neben der Zeit eines Ereignisses. */
const EVENT = 176;
const TOP = 116;
const BOTTOM = PAGE.height - 64;
const BODY = 9.5;
const SMALL = 7.5;

/** Höchstens so viele Zeilen für Angaben, die sich bis zum Abschluss noch ändern können. */
const MAX_LINES = 3;
/** Mehr als so viele Zeichen passen kaum in diese Zeilen; der Umbruch kostet Zeit im Quadrat der Länge. */
const MAX_CHARS = 500;
/** So weit rücken Folgezeilen ein, damit kein Name eine eigene Zeile des Berichts vortäuscht. */
const HANGING = 12;

const font = loadReportFont();

/** Eine Eingabe, wie der Bericht sie nennt: gekürzt, und Leerraum schiebt nichts in eine neue Zeile. */
const entered = (text: string): string => {
  const chars = Array.from(text.replace(/\p{Zs}+/gu, " "));
  return chars.length > MAX_CHARS ? `${chars.slice(0, MAX_CHARS).join("")}…` : chars.join("");
};

/** Bricht an Leerzeichen um, ein zu langes Wort auch mitten darin. */
const wrap = (text: string, size: number, width: number): string[] => {
  const fits = (line: string) => font.width(line, size) <= width;
  const pieces = (word: string): string[] =>
    fits(word)
      ? [word]
      : (word.match(/\[U\+[0-9A-F]{4,6}\]|./gsu) ?? []).reduce<string[]>((lines, char) => {
          const last = lines.at(-1) ?? "";
          return fits(last + char) ? [...lines.slice(0, -1), last + char] : [...lines, char];
        }, []);
  return font
    .shown(text)
    .split(" ")
    .flatMap(pieces)
    .reduce<string[]>((lines, word) => {
      const last = lines.at(-1);
      const longer = `${last} ${word}`;
      return last !== undefined && fits(longer) ? [...lines.slice(0, -1), longer] : [...lines, word];
    }, []);
};

/** Was am Ende von „[U+738B]“ übrig bleibt, wenn die Kürzung mitten darin liegt. */
const CUT_CODE_POINT = /\[(?:U(?:\+[0-9A-F]*)?)?$/;

const clip = (lines: string[]) =>
  lines.length > MAX_LINES
    ? [...lines.slice(0, MAX_LINES - 1), `${lines[MAX_LINES - 1]?.slice(0, -3).replace(CUT_CODE_POINT, "")}…`]
    : lines;

/** Eine Zeile mit ihrem Abstand zur vorigen; ein Block bleibt auf einer Seite zusammen. */
type BlockLine = Omit<TextLine, "y"> & { drop: number; spoken?: string };
type Block = BlockLine[];

const paragraph = (text: string, size: number, x = MARGIN, first = size * 1.4, hanging = 0): Block =>
  wrap(text, size, RIGHT - x - hanging).map((line, index) => ({
    text: line,
    x: index === 0 ? x : x + hanging,
    size,
    drop: index === 0 ? first : size * 1.4,
    spoken: index === 0 ? font.shown(text) : "",
  }));

/** Eine Angabe: die Bezeichnung klein, darunter der Wert. */
const fact = (label: string, value: string): Block => [
  { text: label, x: MARGIN, size: SMALL, drop: 16, spoken: `${label}: ${font.shown(entered(value))}` },
  ...clip(wrap(entered(value), BODY, RIGHT - MARGIN - HANGING)).map((text) => ({
    text,
    x: MARGIN + HANGING,
    size: BODY,
    drop: 13,
    spoken: "",
  })),
];

const EVENTS: Record<LoggedEvent["kind"], string> = {
  created: "Vorgang angelegt / Request created",
  mailed: "E-Mail mit dem Link vom Mailserver angenommen / Email with the link accepted by the mail server",
  opened: "Link geöffnet / Link opened",
  signed: "Unterschrieben / Signed",
  declined: "Abgelehnt / Declined",
  cancelled: "Abgebrochen / Cancelled",
};
const IN_REQUESTERS_BROWSER =
  "(im Browser der damals anfordernden Person / in the browser of the requester at the time)";

/** Immer gleich lang: „2026-12-31 10:00:00 UTC“. */
const timeOf = (at: Date) => `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;

const eventBlock = ({ kind, at, sha256, byRequester, signerName }: Report["events"][number]): Block => {
  const who = signerName === null ? "" : `: ${entered(signerName)}`;
  const where = signerName !== null && byRequester ? ` ${IN_REQUESTERS_BROWSER}` : "";
  const [first, ...rest] = paragraph(`${EVENTS[kind]}${who}${where}`, BODY, EVENT, 0, HANGING);
  return [
    { text: timeOf(at), x: MARGIN, size: BODY, drop: 19 },
    ...(first ? [first] : []),
    ...rest,
    ...(sha256 ? [{ text: `SHA-256 ${sha256}`, x: EVENT, size: SMALL, drop: 11 }] : []),
  ];
};

const SHA_NOTE =
  "SHA-256: die Prüfsumme des PDFs, wie es bei dem Ereignis vorlag, beim Unterschreiben also vor der Unterschrift. Ändert sich ein Zeichen, ändert sie sich. / The checksum of the PDF as it was at the event, so before the signature when signing. If one character changes, it changes.";
const PAGES_NOTE =
  "Ab dem ersten Öffnen gehören die Seiten dieses Berichts dazu. / From the first opening on it includes the pages of this report.";
const PASSED_ON =
  "Die Links hat die anfordernde Person weitergegeben, nicht Schreibzeug. Geprüft wurde nicht, wer sie benutzt hat. / The requester passed on the links, not Schreibzeug. Who used them was not verified.";
/** Steht statt `PASSED_ON`, sobald Schreibzeug Links verschickt (`byMail`). */
const MAILED =
  "Steht oben eine E-Mail zu einer Person, hat Schreibzeug ihr den Link an die Adresse geschickt, die die anfordernde Person eingetragen hat, ohne ihn der anfordernden Person zu zeigen. Die übrigen Links hat sie selbst weitergegeben, oder der Mailserver hat die Annahme nicht bestätigt. Geprüft wurde nicht, ob eine E-Mail ankam, wem die Adresse gehört und wer einen Link benutzt hat. / Where an email is listed above, Schreibzeug sent that person's link to the address the requester had entered, without showing the link to the requester. The requester passed on the other links, or the mail server did not confirm accepting the email. Whether an email arrived, who owns the address and who used a link was not verified.";
const NOTES = [
  "Die Zeiten sind die der Uhr des Servers, in UTC: In Deutschland ist es eine Stunde später, im Sommer zwei. / Times are those of the server's clock, in UTC: Germany is one hour ahead, two in summer.",
  "Einfache elektronische Signatur (eIDAS, Art. 3 Nr. 10 VO (EU) 910/2014). Sie ersetzt nicht die Schriftform (§ 126 BGB); dafür braucht es eine qualifizierte elektronische Signatur (§ 126a BGB). / Simple electronic signature (eIDAS, Art. 3(10) Regulation (EU) 910/2014). It does not replace written form (§ 126 BGB), which takes a qualified electronic signature (§ 126a BGB).",
];

const blocksOf = ({ document, requester, events, signedSha256, byMail }: Report): Block[] => [
  fact("Dokument / Document", document),
  ...(signedSha256 ? [fact("Unterschriebenes PDF, SHA-256 / Signed PDF, SHA-256", signedSha256)] : []),
  fact("Angefordert von / Requested by", requester),
  [{ text: "Verlauf / History", x: MARGIN, size: 11, drop: 28 }],
  ...events.map(eventBlock),
  ...[SHA_NOTE, ...(signedSha256 ? [] : [PAGES_NOTE]), byMail ? MAILED : PASSED_ON, ...NOTES].map(
    (note, index) => paragraph(note, SMALL, MARGIN, index === 0 ? 26 : 14),
  ),
];

const heightOf = (block: Block): number => block.reduce((sum, { drop }) => sum + drop, 0);

type PlacedLine = TextLine & Pick<BlockLine, "spoken">;

/** Der Text am Stück für Screenreader: Nur was der Bericht selbst schreibt, beginnt eine Zeile. */
const spoken = (lines: PlacedLine[]): string =>
  lines.flatMap(({ text, spoken = text }) => spoken || []).join("\n");

/** Verteilt die Blöcke auf Seiten; einer, der nicht mehr passt, beginnt die nächste. */
const paginate = (blocks: Block[]): PlacedLine[][] => {
  const placed = blocks.reduce<{ pages: PlacedLine[][]; at: number }>(
    ({ pages, at }, block) => {
      const next = at + heightOf(block) > BOTTOM && at > TOP;
      const start = next ? TOP : at;
      const lines = block.map(({ drop: _, ...line }, index) => ({
        ...line,
        y: start + heightOf(block.slice(0, index + 1)),
      }));
      const current = next ? [] : (pages.at(-1) ?? []);
      return {
        pages: [...(next ? pages : pages.slice(0, -1)), [...current, ...lines]],
        at: start + heightOf(block),
      };
    },
    { pages: [[]], at: TOP },
  );
  return placed.pages;
};

const TITLE = "Prüfbericht / Audit report";

/** Was auf jeder Seite steht, auch solange der Bericht noch fehlt. */
const heading = (page: number, of: number, note: string[]): TextLine[] => [
  { text: TITLE, x: MARGIN, y: 72, size: 17 },
  ...note.map((text, index) => ({ text, x: MARGIN, y: 88 + 10 * index, size: SMALL })),
  { text: `${TITLE}, ${page} / ${of}`, x: MARGIN, y: PAGE.height - 36, size: SMALL },
];

/** Steht auch im fertigen Bericht noch da, muss also vorher und nachher stimmen. */
const ENTERED_LATER = [
  "Wer das PDF wann geöffnet und unterschrieben hat. Bis zur letzten Unterschrift ist die Seite leer.",
  "Who opened and signed the PDF, and when. Until the last signature this page is empty.",
];

const NOT_NEEDED: TextLine = {
  text: "Diese Seite wurde nicht gebraucht. / This page was not needed.",
  x: MARGIN,
  y: TOP + 16,
  size: BODY,
};

/** Länger als jeder Name: So viel Platz bekommt, was sich bis zum Abschluss noch ändern kann. */
const LONGEST = "W".repeat(500);

/**
 * Wie viele Seiten der Bericht höchstens braucht, wenn diese Personen alle unterschreiben, gleich in
 * welcher Reihenfolge: Bleibt ein Block zusammen, ist unten auf einer vollen Seite weniger Platz frei, als
 * der höchste Block hoch ist. Jede volle Seite trägt also mindestens den Rest. `mailed` sind die, denen der Server
 * den Link schickt: Für jede kommt eine Zeile dazu.
 */
export const reportPagesFor = (signerNames: string[], mailed: string[] = []): number => {
  const event = { at: new Date(0), sha256: "0".repeat(64) };
  const events = signerNames.flatMap((signerName) =>
    // Geöffnet zählt je Person bis zu zweimal (db/schema.ts, signature_events_opened).
    (["opened", "opened", "signed"] as const).map((kind) => ({
      ...event,
      kind,
      signerName,
      byRequester: true,
    })),
  );
  const created = { ...event, kind: "created" as const, signerName: null, byRequester: true };
  const mails = mailed.map((signerName) => ({
    ...event,
    kind: "mailed" as const,
    signerName,
    sha256: null,
    byRequester: false,
  }));
  const report = {
    document: LONGEST,
    requester: LONGEST,
    events: [created, ...mails, ...events],
    byMail: mailed.length > 0,
  };
  const heights = blocksOf(report).map(heightOf);
  const total = heights.reduce((sum, height) => sum + height, 0);
  const usable = BOTTOM - TOP;
  return total <= usable ? 1 : Math.ceil(total / (usable - Math.max(...heights)));
};

/**
 * Die Kopie, auf der ein Vorgang arbeitet: das PDF mit den leeren Seiten für den Bericht am Ende. War es
 * schon signiert, bleibt es, wie es ist, denn neue Seiten machten diese Signaturen ungültig.
 */
export const withReportPages = async (pdf: Uint8Array, signerNames: string[], mailed: string[] = []) => {
  if (hasSignature(pdf)) return { ok: true as const, value: { pdf, pages: 0 } };
  const count = reportPagesFor(signerNames, mailed);
  const blank = Array.from({ length: count }, (_, index) => heading(index + 1, count, ENTERED_LATER));
  const added = await addTextPages(pdf, blank, font);
  return added.ok ? { ok: true as const, value: { pdf: added.value, pages: count } } : added;
};

/** Trägt den Bericht auf die letzten `pages` Seiten ein; null, wenn er dort keinen Platz hat. */
export const enterReport = async (pdf: Uint8Array, pages: number, report: Report, date: Date) => {
  const filled = paginate(blocksOf(report));
  if (filled.length > pages) return null;
  const texts = filled.map((lines): StampPage => ({ lines, contents: `${TITLE}\n${spoken(lines)}` }));
  // Gerechnet war mit dem längsten Bericht; eine Seite, die übrig bleibt, sagt das.
  const unused = Array.from(
    { length: pages - filled.length },
    (): StampPage => ({
      lines: [NOT_NEEDED],
      contents: NOT_NEEDED.text,
    }),
  );
  return stampTextPages(pdf, -pages, [...texts, ...unused], { font, author: "Schreibzeug", date });
};

/** Der Bericht als eigenes PDF, für einen Vorgang ohne Platz dafür. */
export const separateReport = (report: Report): Promise<Uint8Array> => {
  const pages = paginate(blocksOf(report));
  return makeTextPdf(
    pages.map((lines, index) => [...heading(index + 1, pages.length, []), ...lines]),
    font,
    { title: `${TITLE}: ${entered(report.document)}`, language: "de" },
  );
};
