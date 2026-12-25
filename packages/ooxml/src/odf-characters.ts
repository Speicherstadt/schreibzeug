import { HUGE_TAG, OTHER_ENCODING } from "./odt-sections";
import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";

/*
 * Zeichen über U+FFFF (Emoji, seltene Schriftzeichen) in OpenDocument. x2t (core v9.3.2) liest sie richtig als ein
 * Zeichen, schreibt den Text danach aber mit `utf8::utf16to8` in die Office-Datei dazwischen (`simple_element`,
 * OdfFile/Reader/Converter/oox_package.cpp). Das erwartet UTF-16 und nimmt von jedem Zeichen nur die unteren 16 Bit
 * (`mask16`, OdfFile/Common/utf8cpp/utf8/core.h): Aus U+1F600 wird U+F600, und bleibt davon ein halbes Zeichen übrig
 * wie bei U+2D800, bricht die Umwandlung ab.
 *
 * Deshalb bekommt es jede der beiden UTF-16-Hälften als eigenes Zeichen, dessen untere 16 Bit sie sind (U+D83D als
 * U+1D83D): So erlaubt es XML, und `utf16to8` setzt sie wieder zu dem richtigen zusammen. Schreibt x2t den Text
 * einmal richtig, muss das weg, sonst stehen zwei falsche Zeichen da; e2e/odf-characters.spec.ts merkt es.
 */

const inHalves = (character: string): string =>
  character
    .split("")
    .map((half) => String.fromCodePoint(0x10000 + half.charCodeAt(0)))
    .join("");

/** Das Zeichen zu `x1F600` oder `128512`, wenn es über U+FFFF liegt. */
const referenced = (reference: string): string | undefined => {
  const code = Number(reference.startsWith("x") ? `0${reference}` : reference);
  return code > 0xffff && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
};

/** Ein Ziel in der Datei selbst (ein Bild); x2t sucht es unter genau diesem Namen. Andere führen hinaus oder zu `#`. */
const LEADS_AWAY = /^["'](?:#|\/|\.\.\/|[a-z][a-z\d+.-]*:)/i;

/**
 * So viele Zeichen lässt x2t von den Einträgen einer Auswahlliste für Zellen (OdfFile/Reader/Converter/
 * xlsx_data_validation.cpp). Schnitte es zwischen den Hälften ab, bräche die Umwandlung ab.
 */
const LONGEST_LIST = 255;

const ATTRIBUTE_OR_CHARACTER =
  /(\s(?:xlink:href|table:condition)\s*=\s*)("[^"<]*"|'[^'<]*')|[\u{10000}-\u{10ffff}]|&#(x[\da-fA-F]+|\d+);/gu;

const withHalves = (xml: string): string =>
  xml.replace(ATTRIBUTE_OR_CHARACTER, (all, name?: string, value = "", reference?: string) => {
    if (name) {
      const halves = withHalves(value);
      const isKept = name.includes("href")
        ? !LEADS_AWAY.test(value)
        : Array.from(halves).length > LONGEST_LIST;
      return isKept ? all : name + halves;
    }
    const character = reference ? referenced(reference) : all;
    return character ? inHalves(character) : all;
  });

const STYLE_OR_DROP_CAP = new RegExp(`<style:(style|drop-cap)(?=[\\s/>])(${ATTRIBUTES})>`, "g");

/** Je Absatzformat mit Initiale, wie viele Zeichen x2t dafür abtrennt; bei einem ganzen Wort trennt es am Leerraum. */
const dropCapsOf = (xml: string): Map<string, number> => {
  const lengths = new Map<string, number>();
  const styles = [""];
  for (const [, tag, attributes = ""] of xml.matchAll(STYLE_OR_DROP_CAP))
    if (tag === "style") styles[0] = unquoted(attribute("style:name")(attributes)) ?? "";
    else lengths.set(styles[0] ?? "", Number(unquoted(attribute("style:length")(attributes)) ?? 1) || 0);
  return lengths;
};

const TAG_OR_TEXT = new RegExp(`<${ATTRIBUTES}>|[^<]+`, "g");
const PARAGRAPH = new RegExp(`^<text:[ph](?=[\\s/>])(${ATTRIBUTES})>`);
const PARAGRAPH_END = /<\/text:[ph]\s*>/g;

/** Ein Zeichen mit denen davor, die x2t weglässt und nicht mitzählt (`text::add_text`, paragraph_elements.cpp). */
const COUNTED = /(?:[\t\n\r]|&#(?:0*(?:9|10|13)|x0*[9ad]);)*(?:&[^;&]*;|.)/gisu;

/** Die ersten `length` Zeichen jedes Textes bleiben, wie sie sind. */
const withStartsKept = (xml: string, length: number): string =>
  length === 0
    ? withHalves(xml)
    : xml.replace(TAG_OR_TEXT, (part) => {
        if (part.startsWith("<")) return withHalves(part);
        const start = (part.match(COUNTED) ?? []).slice(0, length).join("");
        return start + withHalves(part.slice(start.length));
      });

/**
 * Wie `withHalves`; nur was x2t als Initiale abtrennt (`paragraph::drop_cap_text_docx_convert`,
 * OdfFile/Reader/Format/text_elements.cpp), bleibt: Trennte es zwischen den Hälften, bräche die Umwandlung ab.
 */
const withDropCapsKept = (xml: string): string => {
  const lengths = dropCapsOf(xml);
  const longest = [...lengths.values()].reduce((most, length) => Math.max(most, length), 0);
  // Derselbe Name kann anders maskiert sein (`&amp;` und `&#38;`); dann bleibt lieber ein Zeichen mehr, wie es ist.
  const isEscaped = [...lengths.keys()].some((name) => name.includes("&"));
  // Wie viele Absätze offen sind: In einem Textfeld steht einer im anderen, und auch dort trennt x2t ab.
  const open = [0];
  return xml
    .split(/(?=<text:[ph][\s/>])/)
    .map((piece) => {
      const attributes = PARAGRAPH.exec(piece)?.[1];
      const isNested = (open[0] ?? 0) > 0;
      const ends = piece.match(PARAGRAPH_END)?.length ?? 0;
      const isOpened = attributes !== undefined && !attributes.endsWith("/");
      open[0] = (open[0] ?? 0) + (isOpened ? 1 : 0) - ends;
      const name = unquoted(attribute("text:style-name")(attributes ?? "")) ?? "";
      return withStartsKept(
        piece,
        isNested || isEscaped || name.includes("&") ? longest : (lengths.get(name) ?? 0),
      );
    })
    .join("");
};

/** Das XML eines Teils, aus dem x2t die Zeichen über U+FFFF heil in den Editor bringt. */
export const withWholeCharacters = (xml: string): string => {
  // In CDATA wäre `&#128512;` Text; Office-Programme schreiben es nicht.
  if (OTHER_ENCODING.test(xml) || xml.includes("<![CDATA[")) return xml;
  if (!xml.includes("<style:drop-cap")) return withHalves(xml);
  return HUGE_TAG.test(xml) ? xml : withDropCapsKept(xml);
};
