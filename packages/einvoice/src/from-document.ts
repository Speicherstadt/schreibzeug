import { columnsOf, isGrossPrice, linesFromTable, real } from "./document-lines";
import { type DraftParty, type DraftSeller, isIban, type UncheckedDraft } from "./draft";
import { addDays, DATE_PATTERN, parseDate, parseMoney } from "./german";
import { isSmallBusiness } from "./small-business";
import { statedRate } from "./stated-rate";
import type { Cents } from "./types";

/*
 * What a Word invoice says, read from its text for the e-invoice dialog to start from. The patterns
 * follow how German invoices are laid out (DIN 5008: the sender's line above the address, the
 * address field, the details, a table of lines, the sums, the bank in the footer), as Schreibzeug's
 * invoice template has them. What is not found stays empty for the person to fill in; nothing is
 * guessed that an invoice would then claim.
 */

/** A paragraph or a table, as the document reader gives them (@schreibzeug/ooxml docxContent); `box`: in which text box. */
export type TextBlock =
  | { type: "paragraph"; text: string; box?: number }
  | { type: "table"; rows: string[][] };
export type DocumentText = { body: TextBlock[]; headers: TextBlock[]; footers: TextBlock[] };

export type DocumentPrefill = {
  draft: UncheckedDraft;
  /** The total the document states ("Rechnungsbetrag"), to compare with what the lines add up to. */
  statedTotal: Cents | undefined;
};

/** Absätze mit ihren Umbrüchen und Tabellenzeilen; ein Umbruch kann mitten im Satz stehen. */
const passagesOf = (blocks: TextBlock[]): string[] =>
  blocks.flatMap((block) =>
    block.type === "paragraph" ? [block.text] : block.rows.map((row) => row.join(" · ")),
  );

const linesOf = (blocks: TextBlock[]): string[] =>
  blocks.flatMap((block) => (block.type === "paragraph" ? block.text.split("\n") : passagesOf([block])));

const first = <I, T>(items: I[], read: (item: I) => T | undefined): T | undefined => {
  for (const item of items) {
    const found = read(item);
    if (found !== undefined) return found;
  }
  return undefined;
};

const after = (pattern: RegExp) => (text: string) => real(pattern.exec(text)?.[1]);

/**
 * Mit einer Ziffer, sonst hieße die Rechnung nach „Bitte Rechnungsnummer angeben“ „angeben“. Der
 * Leerraum nach dem Doppelpunkt zählt nur mit ihm, sonst dauert die Suche in langen Lücken zu lange.
 */
const NUMBER = /Rechnungs(?:-?nummer|nr\.?|-Nr\.?)\s*(?::\s*)?([^\s·|,;\d]{0,20}\d[^\s·|,;]*)/i;
const NUMBER_IN_HEADING = /^Rechnung\s+(?:Nr\.?\s*)?([A-Z0-9][\w\-/]*\d[\w\-/]*)\s*$/i;
const dateAfter = (label: string) => new RegExp(`${label}\\s*:?\\s*${DATE_PATTERN.source}`, "i");
const SERVICE = new RegExp(
  `(?:Leistungs(?:zeitraum|datum)|Lieferdatum|Lieferzeitraum)\\s*:?\\s*${DATE_PATTERN.source}(?:\\s*(?:-|–|bis)\\s*${DATE_PATTERN.source})?`,
  "i",
);
// "bis" after a date ends a period ("01.10.2026 bis 20.10.2026"), it is no due date.
const DUE = new RegExp(
  `(?:(?<![\\d.]\\s*)bis\\s+(?:zum\\s+)?|fällig\\s+(?:am\\s+)?|zahlbar\\s+bis\\s+(?:zum\\s+)?)${DATE_PATTERN.source}`,
  "i",
);
const DUE_IN_DAYS = /(?:innerhalb\s+(?:von\s+)?|binnen\s+)(\d{1,3})\s+Tag/i;
const TOTAL = /Rechnungsbetrag|Gesamt-?betrag|Summe\s+brutto|Bruttobetrag|Gesamtsumme|Endbetrag|zu\s+zahlen/i;
/** After a space only digits go on ("DE 123 456 789"), so the next word is not taken along. */
const VAT_ID = /USt-?Id(?:\.|-)?(?:Nr\.?)?\s*:?\s*([A-Z]{2}\s?[\dA-Z]+(?:\s\d[\dA-Z]*)*)/i;
const TAX_NUMBER = /Steuer(?:-?nummer|-?Nr\.?)\s*:?\s*(\d[\d/ ]{7,}\d)/i;
const IBAN = /IBAN\s*:?\s*([A-Z]{2}\d{2}(?:\s?[A-Z\d]){11,30})/i;
const BIC = /BIC\s*:?\s*([A-Z]{6}[A-Z\d]{2}(?:[A-Z\d]{3})?)\b/i;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const POSTCODE_CITY = /^(?:D-)?(\d{5})\s+(.+)$/;
const STREET = /^\D.*\s\d+\s?[a-z]?(?:\s?-\s?\d+)?$/i;
/** Postleitzahl und Ort irgendwo in der Zeile, auch hinter „PLZ/Ort:“ oder in einer Anschrift in einer Zeile. */
const PLACE = /(?<![\d.,/])\d{5}\s+\p{Lu}/u;
/** Ein Ort im Ausland; er zählt nur mit einer Straße davor, sonst wäre auch „1000 Flyer“ einer. */
const PLACE_ABROAD = /(?:^|,\s)(?:[A-Z]{1,3}[- ])?(?:\d[\d-]{3,7}|\d{3} \d{2})\s+\p{Lu}/u;
/** Wie `STREET`, auch „Ring 12/3“ und vor einem Komma. */
const STREET_ABROAD = /^\D.*\s\d+[a-z]?(?:\s?[/-]\s?\d+[a-z]?){0,3}(?:$|,)/i;
/** Was zwischen Name und Straße stehen kann. Steht dort anderes, ist die erste Zeile vielleicht nicht der Name. */
const ATTENTION = /^(?:Herrn?|Frau|z\.\s?Hd\.|zu Händen|c\/o|Abt\.|Abteilung|Buchhaltung)(?:\s|$)/i;
/** Was sagt, dass in einem Textfeld nicht nur Name und Anschrift des Empfängers stehen. */
const NOT_ONLY_BUYER = /[:@]|anschrift|adresse|empfänger|lieferung|(?:liefer|leistungs|einsatz)ort/i;

/** The VAT ID formats with a fixed length, as the European Commission's VIES lists them. */
const VAT_ID_FORMATS: Record<string, RegExp> = {
  AT: /^ATU\d{8}/,
  BE: /^BE[01]\d{9}/,
  DE: /^DE\d{9}/,
  DK: /^DK\d{8}/,
  FI: /^FI\d{8}/,
  IT: /^IT\d{11}/,
  LU: /^LU\d{8}/,
  NL: /^NL\d{9}B\d{2}/,
  PL: /^PL\d{10}/,
  SE: /^SE\d{12}/,
};

/** The VAT ID in the text, as long as its country's format says, or 8 to 12 characters after it. */
const vatIdIn = (text: string): string | undefined => {
  const found = real(VAT_ID.exec(text)?.[1])?.replace(/\s+/g, "").toUpperCase();
  if (!found) return undefined;
  const format = VAT_ID_FORMATS[found.slice(0, 2)];
  if (format) return format.exec(found)?.[0];
  return found.length >= 10 && found.length <= 14 ? found : undefined;
};

/** The IBAN in the text, cut back until its check digits hold ("… 2020 51 BIC" holds without " BIC"). */
const ibanIn = (text: string): string | undefined => {
  const found = IBAN.exec(text)?.[1]?.replace(/\s+/g, "").toUpperCase();
  if (!found) return undefined;
  for (let length = found.length; length >= 15; length--) {
    if (isIban(found.slice(0, length))) return found.slice(0, length).replace(/(.{4})(?=.)/g, "$1 ");
  }
  return undefined;
};

/** Address parts as found; any of them may be missing. */
type FoundAddress = {
  name?: string | undefined;
  street?: string | undefined;
  postcode?: string | undefined;
  city?: string | undefined;
};

/** "Firma · Straße 1 · 12345 Ort" → the parts of a one-line address. */
const addressInLine = (line: string): FoundAddress | undefined => {
  const parts = line
    .split(/\s*[·•|,]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const place = parts.findIndex((part) => POSTCODE_CITY.test(part));
  if (place < 1 || parts.some((part) => /^\[.*\]$/.test(part))) return undefined;
  const [, postcode, city] = POSTCODE_CITY.exec(parts[place] ?? "") ?? [];
  const street = parts
    .slice(1, place)
    .reverse()
    .find((part) => STREET.test(part));
  return { name: parts[0], street, postcode, city };
};

/** Eine Zeile eines Absatzes und in welchem Textfeld sie steht. */
type Line = { text: string; box: number | undefined };

/** So viele Zeilen hat das Anschriftfeld höchstens. */
const FIELD_LINES = 8;

/** The lines in blocks: an empty line ends one, and so does the edge of a text box. */
const blocksIn = (lines: Line[]): Line[][] => {
  const blocks: Line[][] = [];
  for (const [index, line] of lines.entries()) {
    if (line.text.trim() === "") continue;
    const before = lines[index - 1];
    if (before && before.text.trim() !== "" && before.box === line.box) blocks.at(-1)?.push(line);
    else blocks.push([line]);
  }
  return blocks;
};

/** Name, street and place of an address in several lines. */
const addressInBlock = (lines: Line[]): FoundAddress | undefined => {
  const block = lines.slice(0, FIELD_LINES).map(({ text }) => text.trim());
  const place = block.findIndex((line) => POSTCODE_CITY.test(line));
  if (place < 1) return undefined;
  const [, postcode, city] = POSTCODE_CITY.exec(block[place] ?? "") ?? [];
  const street = block
    .slice(0, place)
    .reverse()
    .find((line) => STREET.test(line));
  return {
    name: real(block[0]),
    street: real(street),
    postcode,
    city: real(city),
  };
};

/** „Hauptstr. 1“ und „Hauptstraße 1“ sind dieselbe Straße. */
const squeezed = (text: string) =>
  text
    .toLowerCase()
    .replace(/stra(?:ß|ss)e|str\./g, "str")
    .replace(/\s+/g, "");

/** Wie `addressInLine`, auch in langen Lücken schnell. */
const addressInOneLine = (text: string) => addressInLine(text.replace(/\s+/g, " "));

/** Was Kopfzeile, Fußzeile und Absenderzeile vom Verkäufer nennen: ob ein Name oder eine Straße mit Ort seine sind. */
const sellerIn = (document: DocumentText, sender: string | undefined) => {
  const letterhead = [...linesOf(document.headers), ...linesOf(document.footers)];
  const postcodesIn = (texts: string[]) => texts.flatMap((text) => text.match(/(?<!\d)\d{5}(?!\d)/g) ?? []);
  const named = new Set(postcodesIn(letterhead.filter((text) => PLACE.test(text))));
  // „Rechnung an Kunde AG, …“ sieht aus wie eine Absenderzeile; nennt der Briefkopf einen Ort, gilt der.
  const isSender =
    sender !== undefined &&
    !sender.includes(":") &&
    (named.size === 0 || postcodesIn([sender]).some((postcode) => named.has(postcode)));
  const texts = isSender ? [...letterhead, sender] : letterhead;
  const postcodes = new Set(postcodesIn(texts));
  const parts = new Set(
    texts.flatMap((text) => text.split(/[·•∙●▪*|,;:\n]|\s[–/-]\s|\s{2,}|\s(?=\d{5}\s)/)).map(squeezed),
  );
  return {
    isName: (name: string) => parts.has(squeezed(name)),
    isPlace: (street: string | undefined, place: string) =>
      street !== undefined &&
      parts.has(squeezed(street)) &&
      postcodesIn([place]).some((postcode) => postcodes.has(postcode)),
  };
};

type Seller = ReturnType<typeof sellerIn>;

/** Die Zeilen im Text, in Textfeldern und Tabellen, in denen der Ort einer Anschrift steht, ohne die des Verkäufers. */
const othersPlaces = (document: DocumentText, lines: Line[], seller: Seller): Line[] => {
  const cells = document.body
    .flatMap((block) => (block.type === "table" ? block.rows.flat() : []))
    .flatMap((cell) => cell.split("\n"))
    .map((text): Line => ({ text, box: undefined }));
  const inOrder = (all: Line[]) =>
    all.filter((line, index) => {
      const text = line.text.trim();
      const before = () => all.slice(Math.max(0, index - 3), index).map((one) => one.text.trim());
      if (!PLACE.test(text))
        return PLACE_ABROAD.test(text) && [...before(), text].some((one) => STREET_ABROAD.test(one));
      const street = addressInOneLine(text)?.street ?? before().findLast((one) => STREET.test(one));
      return !seller.isPlace(street, text);
    });
  return [...inOrder(lines), ...inOrder(cells)];
};

/**
 * Der Empfänger in einem Textfeld am Absatz mit der Rechnungsnummer, wenn der Brief damit beginnt; ab `start` stehen
 * die Zeilen nach der Absenderzeile. Die Stelle sagt nicht, wessen Anschrift es ist. Darum zählt sie nur, wenn sie
 * allein im Textfeld steht und im Brief außer der des Verkäufers kein anderer Ort einer Anschrift.
 */
const addressAtNumber = (document: DocumentText, all: Line[], start: number): FoundAddress | undefined => {
  const lines = all.slice(start);
  const number = lines.findIndex(({ text, box }) => box === undefined && text.trim() !== "");
  const heading = lines[number];
  if (!heading || !(NUMBER.test(heading.text) || NUMBER_IN_HEADING.test(heading.text))) return undefined;
  const next = lines.findIndex(({ box }, index) => index > number && box === undefined);
  const near = lines.slice(0, next < 0 ? undefined : next);
  const seller = sellerIn(document, all[start - 1]?.text);
  const [place, ...more] = othersPlaces(document, all, seller).filter((line) => line !== heading);
  if (place?.box === undefined || more.length > 0) return undefined;
  const field = near.filter(({ text, box }) => box === place.box && !addressInOneLine(text));
  const [block = [], ...otherBlocks] = blocksIn(field);
  if (otherBlocks.length > 0 || block.at(-1) !== place) return undefined;
  const between = block.slice(1, -2);
  if (block.length < 3 || !between.every(({ text }) => ATTENTION.test(text.trim()))) return undefined;
  if (!STREET.test(block.at(-2)?.text.trim() ?? "")) return undefined;
  if (seller.isName(block[0]?.text ?? "")) return undefined;
  return block.some(({ text }) => NOT_ONLY_BUYER.test(text)) ? undefined : addressInBlock(block);
};

/**
 * The address field: the first block of text after the sender's line, auch wenn an einer seiner Zeilen ein Textfeld
 * hängt. Eine Anschrift in einem Textfeld davor geht vor, außer es ist die der Absenderzeile: Sie steht oft auch im
 * Informationsblock (DIN 5008). Ohne Absenderzeile ist offen, wessen Anschrift danach käme; dann zählt nur der
 * erste Block. Steht dort keine Anschrift, kann sie am Absatz mit der Rechnungsnummer hängen (`addressAtNumber`).
 */
const addressField = (document: DocumentText, lines: Line[]): FoundAddress => {
  const start = lines.findIndex(({ text }) => addressInLine(text) !== undefined) + 1;
  const sender = addressInLine(lines[start - 1]?.text ?? "");
  const rest = lines.slice(start);
  const last = rest.filter(({ box }) => box === undefined)[FIELD_LINES - 1];
  const after = last ? rest.slice(0, rest.indexOf(last) + 1) : rest;
  const atNumber = () => addressAtNumber(document, lines, start) ?? {};
  if (!sender) return addressInBlock(blocksIn(after)[0] ?? []) ?? atNumber();
  const field = blocksIn(after.filter(({ box }) => box === undefined))[0] ?? [];
  const before = field[0] ? after.slice(0, after.indexOf(field[0])) : after;
  const inBox = first(blocksIn(before.filter(({ box }) => box !== undefined)), (block) => {
    const found = addressInBlock(block);
    const same = found?.postcode === sender.postcode && found?.street === sender.street;
    return same && block.some(({ text }) => text.trim() === sender.name) ? undefined : found;
  });
  return inBox ?? addressInBlock(field) ?? atNumber();
};

const emptyParty = (): DraftParty => ({ name: "", street: "", postcode: "", city: "", country: "DE" });

const party = <T extends DraftParty>(base: T, found: FoundAddress | undefined): T => ({
  ...base,
  name: real(found?.name) ?? base.name,
  street: real(found?.street) ?? base.street,
  postcode: real(found?.postcode) ?? base.postcode,
  city: real(found?.city) ?? base.city,
});

/** The invoice the document's text describes, as far as it can be read. */
export const draftFromDocument = (document: DocumentText): DocumentPrefill => {
  const bodyLines = document.body.flatMap((block): Line[] =>
    block.type === "paragraph" ? block.text.split("\n").map((text) => ({ text, box: block.box })) : [],
  );
  const paragraphs = bodyLines.map(({ text }) => text);
  const all = [...linesOf(document.headers), ...linesOf(document.body), ...linesOf(document.footers)];
  // The seller's details: the sender's line and the footer, as letterheads put them.
  const sellerLines = [
    ...linesOf(document.footers),
    ...paragraphs.slice(-8),
    ...linesOf(document.headers),
    ...paragraphs.slice(0, 3),
  ];

  const issueDate =
    first(all, (text) => parseDate(dateAfter("Rechnungs-?datum").exec(text)?.[1] ?? "")) ??
    first(all, (text) => parseDate(dateAfter("(?:^|\\s)Datum").exec(text)?.[1] ?? ""));
  const service = first(all, (text) => SERVICE.exec(text) ?? undefined);
  const serviceFrom = service ? parseDate(service[1] ?? "") : undefined;
  const serviceTo = service?.[2] ? parseDate(service[2]) : serviceFrom;
  const dueInDays = first(all, (text) => DUE_IN_DAYS.exec(text)?.[1]);
  const dueDate =
    first(all, (text) => parseDate(DUE.exec(text)?.[1] ?? "")) ??
    (issueDate && dueInDays ? addDays(issueDate, Number(dueInDays)) : undefined);

  const smallBusiness = isSmallBusiness(
    passagesOf([...document.headers, ...document.body, ...document.footers]),
  );
  // Bei § 19 steht im Dokument kein Satz; wer im Dialog doch Umsatzsteuer wählt, gibt ihn an.
  const taxRate = smallBusiness
    ? undefined
    : statedRate([...document.headers, ...document.body, ...document.footers]);

  const tables = document.body.flatMap((block) => (block.type === "table" ? [block.rows] : []));
  const lines =
    first(tables, (rows) => {
      const columns = columnsOf(rows[0] ?? []);
      if (!columns) return undefined;
      const rate = smallBusiness ? -1 : columns.rate;
      // Ohne Umsatzsteuer ist brutto gleich netto.
      const isGross = !smallBusiness && isGrossPrice(columns, all);
      const gross = smallBusiness ? -1 : columns.gross;
      return linesFromTable(rows.slice(1), { ...columns, rate, gross, isGross }, taxRate);
    }) ?? [];

  const totalLine = all.filter((text) => TOTAL.test(text)).at(-1);
  const statedTotal = totalLine
    ? [...totalLine.matchAll(/-?\d[\d.\s]*,\d{2}/g)].map((match) => parseMoney(match[0])).at(-1)
    : undefined;

  const sellerFound = first(sellerLines, addressInLine);
  const seller: DraftSeller = {
    ...party({ ...emptyParty() }, sellerFound),
    vatId: first(sellerLines, vatIdIn),
    taxNumber: first(sellerLines, after(TAX_NUMBER)),
    email: first(sellerLines, (text) => EMAIL.exec(text)?.[0]),
    iban: first(sellerLines, ibanIn),
    bic: first(sellerLines, after(BIC))?.toUpperCase(),
  };

  return {
    draft: {
      number: first(all, after(NUMBER)) ?? first(paragraphs, after(NUMBER_IN_HEADING)) ?? "",
      issueDate: issueDate ?? "",
      dueDate,
      serviceFrom,
      serviceTo,
      currency: "EUR",
      seller,
      buyer: party(emptyParty(), addressField(document, bodyLines)),
      lines,
      taxMode: smallBusiness ? "small-business" : "regular",
    },
    statedTotal,
  };
};
