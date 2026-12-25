/* Ob ein Dokument sagt, dass sein Aussteller Kleinunternehmer ist und deshalb keine Umsatzsteuer ausweist. */

/**
 * Steuerfrei sind die Umsätze nach § 19 Abs. 1 UStG; Abs. 2 erklärt den Gesamtumsatz, Abs. 3 den Verzicht
 * (Fassung seit 2025, https://www.gesetze-im-internet.de/ustg_1980/__19.html). Ein anderer Absatz zählt deshalb
 * nicht, auch nicht "§ 19a UStG" oder "§ 19 UStDV". Die Lücken sind begrenzt, damit die Suche schnell bleibt.
 */
const PARAGRAPH =
  "§\\s{0,3}19\\s{0,3}(?:(?:Abs(?:atz|\\.)?\\s{0,3}1|\\(1\\)|I)(?:(?:\\s{0,3}S(?:atz|\\.)?\\s{0,3}|\\s{1,3})\\d)?\\s{0,3})?(?:des\\s{1,3})?(?:UStG|Umsatzsteuergesetz(?:es)?)(?!\\p{L})";
const SMALL_BUSINESS = new RegExp(`${PARAGRAPH}|Kleinunternehmer`, "iu");

const RULE = `(?:${PARAGRAPH}|Kleinunternehmer-?(?:regelung|status))`;
/** Im selben Satz; auf "den Ausweis der Umsatzsteuer nach § 19 UStG" verzichtet gerade ein Kleinunternehmer. */
const GAP = "(?:(?!steuer|ausweis|erhebung|berechnung)[^.;]){0,30}?";
/** "Kein Kleinunternehmer" oder "§ 19 UStG findet keine Anwendung", aber nicht "kein Ausweis, da Kleinunternehmer". */
const DENIED = new RegExp(
  [
    "(?<!\\p{L})(?:keine?|nicht)\\s{1,3}(?:als\\s{1,3})?Kleinunternehmer",
    `${RULE}\\)?,?\\s{1,3}(?:gilt\\s${GAP}nicht(?!\\p{L})|(?:findet|ist|wird|wurde)\\s${GAP}(?:keine\\s{1,3}Anwendung|nicht\\s{1,3}(?:mehr\\s{1,3})?(?:an(?:ge)?w[ae]nd|in\\s{1,3}Anspruch|genutzt)))`,
    `Verzicht\\s{1,3}auf\\s${GAP}${RULE}`,
    `auf\\s${GAP}${RULE}\\)?\\s${GAP}verzichtet`,
    "Option\\s{1,3}zur\\s{1,3}(?:Regelbesteuerung|Umsatzsteuer)",
  ].join("|"),
  "iu",
);

/** Ein Absatz oder eine Tabellenzeile weist auf § 19 UStG hin, ohne zu sagen, dass er gerade nicht gilt. */
export const isSmallBusiness = (texts: string[]): boolean =>
  texts.some((text) => SMALL_BUSINESS.test(text) && !DENIED.test(text));
