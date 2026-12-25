import type { TextBlock } from "./from-document";
import { parseRate } from "./german";
import type { BasisPoints } from "./types";

/** Die Umsatzsteuer als eigenes Wort, nicht die USt-IdNr. oder die Steuernummer. */
const VAT =
  "(?<!\\p{L})(?:(?:umsatz|mehrwert)?steuer(?:satz|betrag)?|ust|mwst|m\\.w\\.st)(?!\\p{L}|\\.?-?\\s?(?:id|nr|nummer))";
const VAT_WORD = new RegExp(VAT, "iu");
/** Höchstens zehn Zeichen, sonst wächst die Laufzeit bei langen Ziffernfolgen quadratisch. */
const NUMBER = "(?<![\\d,]|\\d\\.)\\d[\\d.,]{0,9}";
const PERCENT = "\\s?(?:%|prozent)";
/** Jede Zahl mit Prozentzeichen, auch die erste in "7/19 %" und "7 bzw. 19 %". */
const PERCENTAGES = new RegExp(
  `${NUMBER}(?=${PERCENT}|\\s?(?:[/,&+–-]|und|u\\.|oder|sowie|bis|bzw\\.?)\\s?\\d[\\d.,]{0,9}${PERCENT})`,
  "giu",
);
/** Ein kleiner Nachlass, der sich so nennt, ist kein möglicher Steuersatz. */
const DISCOUNT = /(?<![\d.,])[1-4](?:[.,]\d+)?\s?%\s?(?:skonto|rabatt|nachlass)/gi;
const RATE = `(?<![\\d,]|\\d\\.)\\d{1,2}(?:[.,]\\d{1,2})?${PERCENT}`;
/** Eindeutig an der Umsatzsteuer: "USt (7 %)", "MwSt.-Satz: 7 %", "USt · 7 %" (Zellen); "zzgl. 7 % gesetzl. USt". */
const CLEAR = new RegExp(
  [
    `${VAT}\\.?(?:-?(?:satz|betrag))?[ :(·]{0,4}(?:(?:in Höhe )?von |derzeit )?${RATE}(?= ?(?:$|[\\n\\t·).,;€\\d]|EUR|auf \\d))`,
    `(?:^|[\\n\\t·,;(+]|davon|zzgl\\.|zuzüglich|plus|inkl\\.|inklusive|einschließlich|enthält|enthalten|und) ?${RATE} ?(?:gesetzl(?:\\.|iche[rn]?) )?(?:${VAT}|\\(${VAT}\\.?\\))`,
  ].join("|"),
  "iu",
);
/** Der höchste Satz in der EU (Ungarn); mehr ist eine Zahlungsbedingung ("50 % im Voraus"). */
const HIGHEST_RATE = 2700;

/** "USt %" oder "USt-Satz"; unter "USt 19 %", "Umsatzsteuer" und "Stundensatz zzgl. USt" stehen Beträge. */
export const isRateLabel = (label: string): boolean =>
  /%|^satz|(?:ust|mwst|steuer)\P{L}*(?:prozent)?satz/iu.test(label) && !/\d/.test(label);

/** Was zusammen gelesen wird: ein Absatz, eine Tabellenzeile, eine Zelle mit der Überschrift ihrer Spalte. */
const passagesOf = (block: TextBlock): string[] => {
  if (block.type === "paragraph") return [block.text];
  const [header = [], ...rows] = block.rows;
  const underVat = header.flatMap((label, column) => {
    const unit = isRateLabel(label) ? " %" : "";
    return VAT_WORD.test(label)
      ? rows.map((row) => `${label} · ${(row[column] ?? "").replace(/\d$/, (digit) => digit + unit)}`)
      : [];
  });
  return [...block.rows.map((row) => row.join(" · ")), ...underVat];
};

/** In Zellen mit mehreren Zeilen sagt die Reihenfolge nicht, was zusammengehört: "Rabatt⏎USt · 10 %⏎1,90 €". */
const isClear = (passage: string): boolean =>
  CLEAR.test(passage.includes("\n") ? passage.replaceAll("·", "\n") : passage);

/**
 * Der Steuersatz, den das Dokument nennt; 19 %, wenn es keinen nennt. Offen bleibt er, sobald neben der
 * Umsatzsteuer eine zweite Prozentzahl steht, "ermäßigt", oder unklar ist, wozu die eine gehört: Der Dialog
 * fragt lieber einmal zu oft, als dass eine Position still einen falschen Satz bekommt.
 */
export const statedRate = (blocks: TextBlock[]): BasisPoints | undefined => {
  const passages = blocks
    .flatMap(passagesOf)
    .filter((passage) => VAT_WORD.test(passage))
    .map((passage) => passage.replace(/[^\S\n\t]+/g, " ").replace(DISCOUNT, ""));
  const found = passages.flatMap((passage) => passage.match(PERCENTAGES) ?? []).map(parseRate);
  const [rate, ...others] = new Set(found.filter((value) => value !== undefined && value <= HIGHEST_RATE));
  if (passages.some((passage) => /ermäßigt|(?<!\p{L})erm\./iu.test(passage)) || others.length > 0)
    return undefined;
  if (rate === undefined) return passages.some((passage) => /%/.test(passage)) ? undefined : 1900;
  return passages.some(isClear) ? rate : undefined;
};
