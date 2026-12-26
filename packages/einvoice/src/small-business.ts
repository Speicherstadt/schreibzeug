/* Ob ein Dokument sagt, dass sein Aussteller Kleinunternehmer ist und deshalb keine Umsatzsteuer ausweist. */

/**
 * Steuerfrei sind die Umsätze nach § 19 Abs. 1 UStG, der nach Abs. 4 für Unternehmer aus der übrigen EU entsprechend
 * gilt; Abs. 2 erklärt den Gesamtumsatz, Abs. 3 und 5 den Verzicht, Abs. 6 eine Ausnahme (Fassung seit 2025,
 * https://www.gesetze-im-internet.de/ustg_1980/__19.html). Ein anderer Absatz zählt deshalb nicht, auch nicht
 * "§ 19a UStG" oder "§ 19 UStDV". Die Lücken sind begrenzt, damit die Suche schnell bleibt.
 */
const SUBSECTION = "(?:Abs(?:atz|\\.)?\\s{0,3}(?:[14]|\\([14]\\)|I)|\\([14]\\)|I)";
const PARAGRAPH = `§\\s{0,3}19\\s{0,3}(?:,?\\s{0,3}${SUBSECTION}(?:(?:\\s{0,3}S(?:atz|\\.)?\\s{0,3}|\\s{1,3})\\d)?\\s{0,3})?(?:des\\s{1,3})?(?:UStG|Umsatzsteuergesetz(?:es)?)(?!\\p{L})`;
const SMALL_BUSINESS = new RegExp(`${PARAGRAPH}|Kleinunternehmer`, "iu");

/** "Die Kleinunternehmerregelung (§ 19 UStG)" ist eine Regel, nicht zwei. */
const RULE = `(?:Kleinunternehmer-?(?:regelung|status)(?:,?\\s{1,3}\\(?(?:(?:nach|gemäß|gem\\.|des)\\s{1,3})?${PARAGRAPH})?|${PARAGRAPH})\\)?`;
/**
 * Im selben Satzteil und nicht über die Steuer oder einen anderen Paragraphen: Auf "die USt nach § 19 UStG"
 * verzichtet gerade ein Kleinunternehmer, und "nach § 19 UStG findet § 15 keine Anwendung" sagt auch er.
 */
const GAP =
  "(?:(?!steuer|(?<!\\p{L})(?:ust|u\\.st|mwst|m\\.w\\.st|vat|und)(?!\\p{L})|ausweis|erhebung|berechn)[^.,;§]){0,40}?";
const NOT_USED =
  "(?:mehr\\s{1,3})?(?:an(?:ge)?w[ae]nd|anzuwenden|in\\s{1,3}Anspruch|genutzt|zur\\s{1,3}Anwendung)";
/** Worauf man verzichtet: die Regel selbst, ihre Anwendung oder die Befreiung durch sie. */
const THE_RULE = `(?:(?:die|den|das)\\s{1,3})?(?:(?:Anwendung|Inanspruchnahme|Nutzung|(?:Steuer)?befreiung)\\s{1,3}(?:(?:der|des|von|nach|gemäß|gem\\.)\\s{1,3}){0,2})?(?:sog(?:\\.|enannten?)\\s{1,3})?${RULE}`;

/** "Kein Kleinunternehmer" oder "§ 19 UStG findet keine Anwendung", aber nicht "kein Ausweis, da Kleinunternehmer". */
const DENIED = new RegExp(
  [
    "(?<!\\p{L})(?:keine?|nicht)\\s{1,3}(?:(?:mehr|länger|als|sog\\.|sogenannter?|umsatzsteuerlicher?)\\s{1,3}){0,3}Kleinunternehmer",
    `(?<!\\p{L})kein\\s{1,3}${PARAGRAPH}`,
    `(?<!\\p{L})nicht\\s{1,3}(?:nach|gemäß|gem\\.)\\s{1,3}${RULE}\\s{1,3}(?:umsatz)?steuer(?:frei|befreit)`,
    `keine\\s{1,3}Anwendung\\s{1,3}(?:der|des|von)\\s{1,3}${RULE}`,
    `${RULE},?\\s{1,3}(?:(?:gilt|greift|trifft)\\s${GAP}nicht(?!\\p{L})|(?:(?:findet|ist|wird|wurde|kommt)\\s${GAP})?(?:keine\\s{1,3}Anwendung|nicht\\s{1,3}${NOT_USED}))`,
    `(?<!\\p{L})(?:nehmen?|wenden?|nutzen?)\\s{1,3}${THE_RULE}\\s${GAP}nicht(?!\\p{L})`,
    `${RULE}\\s${GAP}kein(?:en)?\\s{1,3}Gebrauch`,
    `kein(?:en)?\\s{1,3}Gebrauch\\s{1,3}(?:gemacht\\s{1,3})?von\\s{1,3}(?:der\\s{1,3})?${RULE}`,
    `verzicht\\p{L}{0,3}\\s{1,3}(?:(?:nach|gemäß|gem\\.)\\s{1,3}§\\s{0,3}19\\s{1,3}Abs\\.\\s{0,3}3\\s{1,3}UStG\\s{1,3})?auf\\s{1,3}${THE_RULE}`,
    `(?<!\\p{L})auf\\s{1,3}${THE_RULE}\\s${GAP}verzichtet`,
    "Option\\s{1,3}zur\\s{1,3}(?:Regelbesteuerung|Umsatzsteuer)",
    "zur\\s{1,3}(?:Regelbesteuerung|Umsatzsteuer)\\s{1,3}optiert",
    `Kleinunternehmer(?:regelung)?(?:\\s{1,3}\\(?(?:(?:nach|gemäß|gem\\.)\\s{1,3})?${PARAGRAPH}\\)?)?\\s{0,3}[:·]\\s{0,3}nein(?!\\p{L})`,
  ].join("|"),
  "iu",
);

/** Ein Absatz oder eine Tabellenzeile weist auf § 19 UStG hin, ohne zu sagen, dass er gerade nicht gilt. */
export const isSmallBusiness = (texts: string[]): boolean =>
  texts.some((text) => SMALL_BUSINESS.test(text) && !DENIED.test(text));
