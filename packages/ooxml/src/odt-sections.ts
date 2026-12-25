import { strFromU8, unzipSync } from "fflate";
import { withParts } from "./repack";
import { boundedUnzip, MAX_UNZIPPED_BYTES } from "./unzip";

/*
 * Kopf- und Fußzeilen jedes Abschnitts einer .odt (#571). Ein Abschnitt ist in OpenDocument eine Seitenvorlage
 * (`style:master-page`) mit einem Seitenformat (`style:page-layout`). x2t verliert sie an zwei Stellen:
 *
 * - Beim Lesen sind zwei Seitenvorlagen mit demselben Format ein Abschnitt (core OdfFile/Reader/Format/
 *   text_elements.cpp); überall gilt dann die Kopfzeile der letzten.
 * - Beim Schreiben bekommt ein Abschnitt mit Kopf- und Fußzeile sie nur, wenn `w:titlePg` („erste Seite anders“)
 *   dasteht, auch ausgeschaltet; sonst nur der letzte (core OdfFile/Writer/Converter/DocxConverter.cpp).
 */

const STYLES = "styles.xml";
const DOCUMENT = "word/document.xml";
// Kein Ausdruck läuft über das nächste `<` oder das nächste Format hinaus: Sonst brauchte eine kleine bösartige
// Datei beim Öffnen Minuten, und so lange stünde die Seite.
const LAYOUT =
  /<style:page-layout(?: [^<>]*)?(?<!\/)>(?:(?!<style:page-layout[ >])[\s\S])*?<\/style:page-layout>/g;
const MASTER_PAGE = /<style:master-page [^<>]*>/g;
const SECTION = /<w:sectPr(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:sectPr>)/g;
const TITLE_PAGE = /<w:titlePg(?![^>]* w:val="(?:0|false|off)")/;
/** Aus- wie angeschaltet genügt es x2t, um Kopf- und Fußzeilen zu schreiben. */
const TITLE_PAGE_OFF = '<w:titlePg w:val="0"/>';
const OWN_HEADER = /<w:(?:header|footer)Reference /;
const CONTINUOUS = /<w:type w:val="continuous"\s*\/>/;
const NEXT_PAGE = '<w:type w:val="nextPage"/>';
const SECTION_CHANGE = /<w:sectPrChange[\s\S]*?<\/w:sectPrChange>/g;
const FIRST_PAGE = /<style:(header|footer)-first(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/style:\1-first>)/g;
/** Die Seitenvorlagen von x2t: eine je Abschnitt in ihrer Reihenfolge, auch ohne Inhalt, und „Standard“, der letzte. */
const SECTION_PAGE =
  /<style:master-page [^>]*style:name="(MasterPage\d+|Standard)"[^>]*(?:\/>|(?<!\/)>[\s\S]*?<\/style:master-page>)/g;
const nameOf = (layout: string) =>
  / style:name="([^"]*)"/.exec(/^<[^>]*>/.exec(layout)?.[0] ?? "")?.[1] ?? "";
const layoutOf = (masterPage: string) => / style:page-layout-name="([^"]*)"/.exec(masterPage)?.[1];

/** `styles.xml`, in der jede Seitenvorlage ein eigenes Seitenformat hat, eine Kopie des gemeinsamen. */
const separateLayouts = (styles: string): string => {
  // Steht ein Kommentar in der Kopfzeile mehrerer Abschnitte, stürzt die Engine beim Tippen ab (sdkjs,
  // word/Editor/Comments.js, ParaComment.SaveRecalculateObject). Ohne eigenes Format bleibt es ein Abschnitt.
  if (styles.includes("<office:annotation")) return styles;
  const layouts = new Map([...styles.matchAll(LAYOUT)].map(([xml]) => [nameOf(xml), xml]));
  const longest = Math.max(0, ...[...layouts.values()].map((xml) => xml.length));
  // Die Datei kann von Fremden kommen: Tausende Vorlagen mit einem riesigen Format sind keine echte.
  if (longest * [...styles.matchAll(MASTER_PAGE)].length > MAX_UNZIPPED_BYTES) return styles;
  // Länger als jeder vorhandene Name, also noch frei.
  const digits = Math.max(0, ...[...layouts.keys()].map((name) => name.length));
  const used = new Set<string>();
  const copies: string[] = [];
  const separated = styles.replace(MASTER_PAGE, (masterPage) => {
    const name = layoutOf(masterPage);
    const layout = name === undefined ? undefined : layouts.get(name);
    if (name === undefined || layout === undefined) return masterPage;
    if (!used.has(name)) {
      used.add(name);
      return masterPage;
    }
    const copy = `kopie${String(copies.length + 1).padStart(digits, "0")}`;
    copies.push(layout.replace(` style:name="${name}"`, () => ` style:name="${copy}"`));
    return masterPage.replace(` style:page-layout-name="${name}"`, () => ` style:page-layout-name="${copy}"`);
  });
  return copies.length === 0
    ? styles
    : separated.replace("</office:automatic-styles>", () => `${copies.join("")}</office:automatic-styles>`);
};

const partOf = (file: Uint8Array, part: string): string =>
  strFromU8(unzipSync(file, { filter: ({ name }) => name === part })[part] ?? new Uint8Array());

/** Die .odt, deren Abschnitte im Editor alle ankommen; sonst dieselben Bytes. */
export const separateOdtSections = (odt: Uint8Array): Uint8Array => {
  try {
    const styles = strFromU8(boundedUnzip(odt, (name) => name === STYLES)[STYLES] ?? new Uint8Array());
    const separated = separateLayouts(styles);
    if (separated === styles) return odt;
    boundedUnzip(odt);
    return withParts(odt, { [STYLES]: separated });
  } catch (error) {
    // Lieber mit den Kopfzeilen nur eines Abschnitts geöffnet als gar nicht.
    console.warn("The sections of the .odt could not be prepared for the editor.", error);
    return odt;
  }
};

/**
 * Eine .docx auf dem Weg zur .odt und je Abschnitt, ob seine erste Seite wirklich anders ist: `undefined`, wenn er
 * keine Seitenvorlage bekommt, und leer bei nur einem Abschnitt, an dem nichts zu ändern ist.
 */
export type SectionHeaders = { docx: Uint8Array; firstPages: (boolean | undefined)[] };

/** Wie viele Spalten x2t in einem Abschnitt zählt (core DocxConverter.cpp, `compare`). */
const columnsOf = (section = ""): number => {
  const columns = Number(/<w:cols [^>]*w:num="(\d+)"/.exec(section)?.[1] ?? 1);
  return Math.min(columns, section.match(/<w:col /g)?.length ?? columns);
};

/**
 * Ob x2t einen Abschnitt als Bereich im Text schreibt, ohne eigene Seitenvorlage: fortlaufend und mit anderer
 * Spaltenzahl als der davor (core DocxConverter.cpp, `convert` vor `add_master_page`).
 */
const isInText = (section: string, previous?: string): boolean =>
  CONTINUOUS.test(section) && section.includes("<w:cols ") && columnsOf(section) !== columnsOf(previous);

/**
 * Die .docx, in der x2t zu jedem Abschnitt seine Kopf- und Fußzeilen schreibt: mit einem ausgeschalteten
 * `w:titlePg`, wo es sie sonst ausließe, und auf neuer Seite, wo die Seitenvorlage selbst andere Spalten hat. Ein
 * fortlaufender Abschnitt ohne eigene bleibt, wie er ist: Er bekäme einen Seitenumbruch.
 */
export const withSectionHeaders = (docx: Uint8Array): SectionHeaders => {
  const document = partOf(docx, DOCUMENT).replace(SECTION_CHANGE, "");
  const found = [...document.matchAll(SECTION)];
  if (found.length < 2) return { docx, firstPages: [] };
  const [header, footer] = [document.indexOf("<w:headerReference "), document.indexOf("<w:footerReference ")];
  const bothSince = header < 0 || footer < 0 ? document.length : Math.max(header, footer);
  const sections = found.map(({ 0: xml, index }, at) => {
    const hasOwn = OWN_HEADER.test(xml);
    const onPage = hasOwn && isInText(xml, found[at - 1]?.[0]) ? xml.replace(CONTINUOUS, NEXT_PAGE) : xml;
    const isLeftOut = index + xml.length > bothSince && !xml.includes("<w:titlePg");
    const isJoined = !hasOwn && CONTINUOUS.test(xml);
    return isLeftOut && !isJoined ? onPage.replace("</w:sectPr>", `${TITLE_PAGE_OFF}</w:sectPr>`) : onPage;
  });
  const firstPages = sections.map((xml, at) =>
    isInText(xml, sections[at - 1]) ? undefined : TITLE_PAGE.test(xml),
  );
  if (sections.every((xml, at) => xml === found[at]?.[0])) return { docx, firstPages };
  const next = sections.values();
  const complete = document.replace(SECTION, (xml) => next.next().value ?? xml);
  return { docx: withParts(docx, { [DOCUMENT]: complete }), firstPages };
};

/** Die .odt ohne die leeren ersten Seiten, die x2t auch zu einem ausgeschalteten `w:titlePg` schreibt. */
export const withoutEmptyFirstPages = (
  odt: Uint8Array,
  firstPages: SectionHeaders["firstPages"],
): Uint8Array => {
  if (firstPages.length === 0) return odt;
  const styles = partOf(odt, STYLES);
  const expected = firstPages.filter((it) => it !== undefined);
  const pages = [...styles.matchAll(SECTION_PAGE)]
    .map(([, name = ""]) => name)
    .filter((it) => it !== "Standard");
  if (expected.includes(true) && pages.length !== expected.length)
    throw new Error(`The .odt has ${pages.length} page styles for ${expected.length} sections.`);
  const cleaned = styles.replace(SECTION_PAGE, (page, name: string) =>
    (name === "Standard" ? firstPages.at(-1) : expected[pages.indexOf(name)])
      ? page
      : page.replace(FIRST_PAGE, ""),
  );
  return cleaned === styles ? odt : withParts(odt, { [STYLES]: cleaned });
};
