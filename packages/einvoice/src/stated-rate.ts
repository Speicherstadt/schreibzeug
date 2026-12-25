import type { TextBlock } from "./from-document";
import { parseRate } from "./german";
import type { BasisPoints } from "./types";

/** Die Umsatzsteuer als eigenes Wort, nicht die USt-IdNr. oder die Steuernummer. */
const VAT =
  "(?<!\\p{L})(?:(?:umsatz|mehrwert)?steuer(?:satz|betrag)?|ust|mwst|m\\.w\\.st)(?!\\p{L}|\\.?-?\\s?(?:id|nr|nummer))";
/** Eine Zahl nie ab ihrer Mitte: "7.0 %" ist nicht 0 %. Höchstens sechs Zeichen, damit die Laufzeit begrenzt bleibt. */
const NUMBER = "(?<!\\d|\\d[.,])(\\d{1,3}(?:[.,]\\d{1,3})?)";
const PERCENT = "[\\s-]{0,3}(?:%|prozent|v\\.?\\s?h(?!\\p{L}))";
/** Jede Prozentzahl, auch die erste in "7/19 %" und "7 bzw. 19 %". */
const PERCENTAGE = new RegExp(
  `${NUMBER}(?=${PERCENT}|[^\\p{L}\\d]{0,3}(?:und|u\\.|oder|sowie|bis|bzw\\.?)?\\s?\\d{1,3}(?:[.,]\\d{1,3})?${PERCENT})`,
  "giu",
);
/** "USt: 7 %", "MwSt.-Satz (7 %)", "USt · 7 %" (Zellen) und "7 % gesetzl. USt", nicht "7 % USt-frei". */
const RATE_AFTER = `${VAT}\\.?(?:-?(?:satz|betrag))?[\\s:(·]{0,4}(?:(?:in Höhe )?von |derzeit )?${NUMBER}${PERCENT}`;
const RATE_BEFORE = `${NUMBER}${PERCENT}[\\s(]{0,2}(?:gesetzl(?:\\.|iche[rn]?)\\s)?${VAT}(?!\\.?-\\p{L})`;
/** Ein Nachlass, der sich so nennt, steht oft gleich hinter "MwSt.": "zzgl. 19 % MwSt. 2 % Skonto". */
const NEXT_TO_VAT = new RegExp(`${RATE_AFTER}(?![^\\S\\n]?(?:skonto|rabatt|nachlass))|${RATE_BEFORE}`, "giu");
/** Davor und dahinter darf nichts stehen, wozu die Zahl sonst gehören könnte ("Provision zzgl. USt 7 %"). */
const CLEARLY_VAT = new RegExp(
  `(?:^|[\\n\\t·,;(]) ?(?:(?:zzgl\\.?|zuzüglich|inkl\\.?|enthaltene) )?(?:der )?(?:gesetzlichen )?${RATE_AFTER}(?= ?(?:$|[^\\p{L}\\s%-]|[\\n\\t]|EUR|auf \\d))|(?:^|[\\n\\t·,;(+]|zzgl\\.?|zuzüglich|plus|inkl\\.?|inklusive|einschließlich|enthält|enthalten|davon|und) ?${RATE_BEFORE}`,
  "iu",
);
/** Was sich Nachlass nennt, ist kein genannter Satz: "2 % Skonto auf den Betrag inkl. MwSt." */
const DISCOUNT = /\d[\d.,]{0,5}\s?%\s?(?:skonto|rabatt|nachlass)/gi;
/** Der höchste Satz in der EU (Ungarn); mehr ist eine Zahlungsbedingung ("MwSt. 50 % im Voraus"). */
const HIGHEST_RATE = 2700;
/** § 12 UStG, dazu 0 %. */
const GERMAN_RATES = [1900, 700, 0];

/** "USt %" oder "USt-Satz"; unter "USt 19 %", "Umsatzsteuer" und "Stundensatz zzgl. USt" stehen Beträge. */
export const isRateLabel = (label: string): boolean =>
  /%|^satz|(?:ust|mwst|steuer)\P{L}*(?:prozent)?satz/iu.test(label) && !/\d/.test(label);

/** Unter "USt %", "USt-Satz" oder "USt" steht der Satz oft ohne Prozentzeichen: "7". */
const ratesInColumns = (rows: string[][]): string[] =>
  (rows[0] ?? []).flatMap((_, column) => {
    const cells = rows.map((row) => (row[column] ?? "").trim());
    const isRate = cells.some(isRateLabel);
    const isVat = cells.some((cell) => new RegExp(VAT, "iu").test(cell));
    const pattern = isRate ? /^\d{1,2}(?:[.,]\d{1,2})?$/ : /^\d{1,2}(?:[.,]\d)?$/;
    return isRate || isVat ? cells.filter((cell) => pattern.test(cell)) : [];
  });

/**
 * Der Steuersatz, den das Dokument nennt; 19 %, wenn es keinen nennt. Übernommen wird nur ein deutscher Satz, der
 * im ganzen Dokument der einzige ist, 7 % und 0 % außerdem nur, wenn sie eindeutig zur Umsatzsteuer gehören.
 * Sonst bleibt er offen: Der Dialog fragt lieber einmal zu oft, als dass still ein falscher Satz gilt.
 */
export const statedRate = (blocks: TextBlock[]): BasisPoints | undefined => {
  const passages = blocks
    .flatMap((block) =>
      block.type === "paragraph" ? [block.text] : block.rows.map((row) => row.join(" · ")),
    )
    .map((passage) => passage.replace(/[^\S\n\t]+/g, " "));
  const nextToVat = passages.flatMap((passage) =>
    [...passage.matchAll(NEXT_TO_VAT)].map((match) => parseRate(match[1] ?? match[2] ?? "") ?? 0),
  );
  const anywhere = [
    ...passages.flatMap((passage) => passage.match(PERCENTAGE) ?? []),
    ...blocks.flatMap((block) => (block.type === "table" ? ratesInColumns(block.rows) : [])),
  ].map((text) => parseRate(text) ?? 0);
  const [rate, ...others] = new Set([
    ...nextToVat.filter((value) => value <= HIGHEST_RATE),
    ...anywhere.filter((value) => GERMAN_RATES.includes(value)),
  ]);
  const aboutVat = passages.filter((passage) => new RegExp(VAT, "iu").test(passage));
  if (others.length > 0 || aboutVat.some((passage) => /ermäßigt|(?<!\p{L})erm\./iu.test(passage)))
    return undefined;
  if (rate === undefined) {
    const isNamed = aboutVat.some((passage) => new RegExp(PERCENT, "iu").test(passage.replace(DISCOUNT, "")));
    return isNamed ? undefined : 1900;
  }
  if (rate === 1900) return rate;
  // In Zellen mit mehreren Zeilen sagt die Reihenfolge nicht, was zusammengehört: "Rabatt⏎USt · 7 %⏎19,00 €".
  // Der Strich trennt sie, denn über einen Umbruch allein liest RATE_AFTER hinweg.
  const isClear = passages.some((passage) =>
    CLEARLY_VAT.test(passage.includes("\n") ? passage.replaceAll("·", "|\n") : passage),
  );
  return GERMAN_RATES.includes(rate) && isClear ? rate : undefined;
};
