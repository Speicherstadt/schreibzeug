import { strFromU8 } from "fflate";
import { MAX_LENGTH } from "./odt-comment-marks";
import { type AreaKind, areasWithoutRoom, withOwnAreas, withoutAreas } from "./odt-page-areas";
import { canReturnToPageStyle } from "./odt-page-styles";
import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";
import { type OdtParts, withoutPageMarks, withTitlePages } from "./odt-title-pages";
import { withParts } from "./repack";
import { boundedUnzip } from "./unzip";

/*
 * Kopf- und Fußzeilen jedes Abschnitts einer .odt (#571). Ein Abschnitt ist in OpenDocument eine Seitenvorlage
 * (`style:master-page`) mit einem Seitenformat (`style:page-layout`). x2t verliert sie an vier Stellen:
 *
 * - Beim Lesen sind zwei Seitenvorlagen mit demselben Format ein Abschnitt (core OdfFile/Reader/Format/
 *   text_elements.cpp); überall gilt dann die Kopfzeile der letzten.
 * - Läuft der Text einer Titelseite weiter, bekommt auch sie die Kopfzeile der Folgeseiten (odt-title-pages.ts).
 * - Eine Seitenvorlage ohne Kopfzeile erbt die der vorigen (odt-page-areas.ts).
 * - Beim Schreiben bekommt ein Abschnitt mit Kopf- und Fußzeile sie nur, wenn `w:titlePg` („erste Seite anders“)
 *   dasteht, auch ausgeschaltet; sonst nur der letzte (core OdfFile/Writer/Converter/DocxConverter.cpp).
 */

const STYLES = "styles.xml";
/** XML-Kommentare, CDATA und Verarbeitungsanweisungen: Darin stünden Tags, die keine sind. */
const OPAQUE = /<!|<\?(?!xml\s)/;
/** Mehr Zeichen haben die Kopien in keinem echten Text; je Million braucht x2t bis zu 1 s und 200 MB. */
const MAX_COPIES = 1_000_000;
/**
 * Abschnitte mal Zeichen aller Kopf- und Fußzeilen: So wächst die Zeit von x2t, wenn es sie zu jedem schreibt. Darüber
 * rechnet es viele Sekunden oder stürzt ab.
 */
const MAX_WORK = 500_000_000;
const HEADER_PART = /^word\/(?:header|footer)\d*\.xml$/;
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
  if (OPAQUE.test(styles)) return styles;
  const layouts = new Map([...styles.matchAll(LAYOUT)].map(([xml]) => [nameOf(xml), xml]));
  const longest = Math.max(0, ...[...layouts.values()].map((xml) => xml.length));
  // Die Datei kann von Fremden kommen: Tausende Vorlagen mit einem riesigen Format sind keine echte.
  if (longest * ([...styles.matchAll(MASTER_PAGE)].length - 1) > MAX_COPIES) return styles;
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
  strFromU8(boundedUnzip(file, (name) => name === part)[part] ?? new Uint8Array());

const STYLE = new RegExp(`<style:style(?=\\s)(${ATTRIBUTES})>`, "g");
const BLOCK = new RegExp(`<(?:text:p|text:h|table:table)(?=\\s)(${ATTRIBUTES})>`, "g");
const usedStyle = attribute("(?:text|table):style-name");
const styleName = attribute("style:name");
const parentName = attribute("style:parent-style-name");
const startedPage = attribute("style:master-page-name");

/** Wie oft der Text eine Seitenvorlage beginnt, auch über die Formatvorlage, auf der die des Absatzes beruht. */
const pageStartsIn = (content: string, styles: string): number => {
  const tags = [styles, content].flatMap((xml) =>
    [...xml.matchAll(STYLE)].map(([, attributes = ""]) => attributes),
  );
  const starting = new Set(
    tags.filter((tag) => unquoted(startedPage(tag))).map((tag) => unquoted(styleName(tag))),
  );
  const based = tags.filter((tag) => starting.has(unquoted(parentName(tag))));
  const names = new Set([...starting, ...based.map((tag) => unquoted(styleName(tag)))]);
  return [...content.matchAll(BLOCK)].filter(([, tag = ""]) => names.has(unquoted(usedStyle(tag)))).length;
};

/**
 * Entitäten und Zeilenumbrüche in Namen und XML-Kommentare im Text schreibt kein Textprogramm (`style:name` ist ein
 * NCName), und die Suche verstünde sie anders als x2t.
 */
const ODD_NAME = /(?:style:name|style-name|page-name)\s*=\s*(?:"[^"<]*[&\t\r\n]|'[^'<]*[&\t\r\n])/;
/** Anderes als UTF-8 läse die Suche falsch. */
export const OTHER_ENCODING = /\0|^\ufeff?<\?xml\s[^>]*encoding\s*=\s*["'](?!utf-8["'])/i;
/** An so langen Tags geben die Ausdrücke in Safari still auf, statt zu treffen. */
export const HUGE_TAG = /<[^<]{100000}/;
const isUnclear = (xml: string): boolean =>
  HUGE_TAG.test(xml) || OPAQUE.test(xml) || OTHER_ENCODING.test(xml) || ODD_NAME.test(xml);

/** Ob x2t die Datei mit getrennten Abschnitten noch speichern kann: Jeder bekommt dabei eigene Kopf- und Fußzeilen. */
const canBeSaved = (content: string, styles: string): boolean => {
  const longest = styles
    .split(/<style:master-page\s/)
    .slice(1)
    .reduce((most, page) => Math.max(most, page.length), 0);
  return pageStartsIn(content, styles) ** 2 * longest <= MAX_WORK;
};

/**
 * Ob ein Kommentar in Kopf- oder Fußzeilen in mehreren Abschnitten stünde: Dann stürzt die Engine beim Tippen ab (sdkjs,
 * word/Editor/Comments.js, ParaComment.SaveRecalculateObject). Ohne eigenes Format bleibt es ein Abschnitt.
 */
const wouldRepeatComments = (styles: string, content: string): boolean =>
  styles.includes("<office:annotation") &&
  (Math.max(styles.length, content.length) > MAX_LENGTH || canReturnToPageStyle(content, styles));

/** Die beiden Teile, mit denen alle Abschnitte im Editor ankommen; dieselben, wenn es nichts zu ändern gibt oder nicht geht. */
export const withSeparateSections = (parts: OdtParts): OdtParts => {
  if (isUnclear(parts.content) || isUnclear(parts.styles)) return parts;
  // Ein Kommentar in einer Kopfzeile darf nur in einem Abschnitt stehen; hier kämen welche dazu.
  const hasComments = parts.styles.includes("<office:annotation");
  const titled = hasComments ? parts : withTitlePages(parts);
  const complete = hasComments ? parts.styles : withOwnAreas(titled.styles);
  const styles = separateLayouts(complete);
  // Ohne eigenes Format wäre eine neue Titelseite kein Abschnitt für sich.
  const isJoined = titled !== parts && styles === complete;
  return isJoined || wouldRepeatComments(parts.styles, parts.content) || !canBeSaved(titled.content, styles)
    ? parts
    : { content: complete === titled.styles ? titled.content : withoutPageMarks(titled), styles };
};

/**
 * Eine .docx auf dem Weg zur .odt und je Abschnitt, ob seine erste Seite wirklich anders ist: `undefined`, wenn er
 * keine Seitenvorlage bekommt, und leer, wenn nichts zu ändern ist. `withoutRoom`: seine Kopf- und Fußzeilen, für die
 * auf der Seite kein Platz ist; fehlt, wenn es keine gibt.
 */
export type SectionHeaders = {
  docx: Uint8Array;
  firstPages: (boolean | undefined)[];
  withoutRoom?: AreaKind[][];
};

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
  const roomless = found.map(([xml]) => areasWithoutRoom(xml));
  const areas = roomless.some((kinds) => kinds.length > 0) ? { withoutRoom: roomless } : {};
  if (found.length < 2) return { docx, firstPages: [], ...areas };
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
  if (sections.every((xml, at) => xml === found[at]?.[0])) return { docx, firstPages, ...areas };
  const parts = boundedUnzip(docx);
  const headers = Object.entries(parts).filter(([name]) => HEADER_PART.test(name));
  const length = headers.reduce((sum, [, bytes]) => sum + bytes.length, 0);
  // Lieber wie bisher gespeichert, als dass x2t eine Minute rechnet und dann abstürzt.
  if (length * found.length > MAX_WORK) return { docx, firstPages: [] };
  const next = sections.values();
  const complete = document.replace(SECTION, (xml) => next.next().value ?? xml);
  return { docx: withParts(docx, { [DOCUMENT]: complete }, parts), firstPages, ...areas };
};

/**
 * Die .odt ohne die leeren ersten Seiten, die x2t auch zu einem ausgeschalteten `w:titlePg` schreibt, und ohne leere
 * Kopf- und Fußzeilen, für die im Editor kein Platz war.
 */
export const withoutEmptyFirstPages = (
  odt: Uint8Array,
  firstPages: SectionHeaders["firstPages"],
  withoutRoom: AreaKind[][] = [],
): Uint8Array => {
  if (firstPages.length === 0 && withoutRoom.length === 0) return odt;
  const styles = partOf(odt, STYLES);
  // Ein einziger Abschnitt hat keine `firstPages`, x2t schreibt aber auch zu ihm eine Vorlage.
  const expected =
    firstPages.length === 0
      ? [...withoutRoom.keys()]
      : [...firstPages.keys()].filter((at) => firstPages[at] !== undefined);
  const pages = [...styles.matchAll(SECTION_PAGE)]
    .map(([, name = ""]) => name)
    .filter((it) => it !== "Standard");
  const isComplete = pages.length === expected.length;
  if (firstPages.includes(true) && !isComplete)
    throw new Error(`The .odt has ${pages.length} page styles for ${expected.length} sections.`);
  const isFirst = new Map(pages.map((name, at) => [name, firstPages[expected[at] ?? -1]]));
  const cleaned = styles.replace(SECTION_PAGE, (page, name: string) =>
    firstPages.length === 0 || (name === "Standard" ? firstPages.at(-1) : isFirst.get(name))
      ? page
      : page.replace(FIRST_PAGE, ""),
  );
  const areas = new Map([
    ...(isComplete ? pages.map((name, at) => [name, withoutRoom[expected[at] ?? -1] ?? []] as const) : []),
    ["Standard", withoutRoom.at(-1) ?? []] as const,
  ]);
  const complete = withoutAreas(cleaned, areas);
  return complete === styles ? odt : withParts(odt, { [STYLES]: complete }, boundedUnzip(odt));
};
