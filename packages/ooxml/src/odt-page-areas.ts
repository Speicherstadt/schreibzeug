import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";

/*
 * Kopf- und Fußzeilen der Seitenvorlagen einer .odt. Eine Vorlage ohne Kopfzeile hat in .docx keinen Verweis, und das
 * heißt dort: die des vorigen Abschnitts (ISO/IEC 29500-1, 17.10.5). Im Editor bekommt sie deshalb eine leere, und
 * beim Speichern wird aus der wieder keine: x2t hielte sonst Platz für sie frei.
 */

export type AreaKind = "header" | "footer";
const KINDS: AreaKind[] = ["header", "footer"];

const PAGE = new RegExp(`<style:master-page(?=[\\s/>])(${ATTRIBUTES})>`, "g");
const PAGE_END = "</style:master-page>";
const pageName = attribute("style:name");

/** Eine Seitenvorlage: ihre Attribute, ihr Inhalt und wo sie in `styles.xml` steht. */
export type PageStyle = { name: string; attributes: string; body: string; from: number; to: number };

export const pageStylesIn = (styles: string): PageStyle[] => {
  const tags = [...styles.matchAll(PAGE)];
  return tags.map(({ 0: tag, 1: inner = "", index }, at) => {
    const isEmpty = inner.endsWith("/");
    const attributes = isEmpty ? inner.slice(0, -1) : inner;
    const start = index + tag.length;
    // Nie über die nächste Vorlage hinaus: Sonst suchte jede ohne Ende bis zum Schluss der Datei.
    const rest = isEmpty ? "" : styles.slice(start, tags[at + 1]?.index ?? styles.length);
    const end = rest.indexOf(PAGE_END);
    return {
      name: unquoted(pageName(attributes)) ?? "",
      attributes,
      body: end < 0 ? "" : rest.slice(0, end),
      from: index,
      to: end < 0 ? start : start + end + PAGE_END.length,
    };
  });
};

/** Der Inhalt einer Kopf- oder Fußzeile, etwa `header-first`; `undefined`, wenn die Seitenvorlage keine hat. */
export const areaOf = ({ body }: Pick<PageStyle, "body">, area: string): string | undefined => {
  const open = new RegExp(`<style:${area}(?=[\\s/>])${ATTRIBUTES}>`).exec(body);
  if (!open) return undefined;
  if (open[0].endsWith("/>")) return "";
  const start = open.index + open[0].length;
  const end = body.indexOf(`</style:${area}>`, start);
  return end < 0 ? "" : body.slice(start, end);
};

export const EMPTY = "<text:p/>";
export const area = (name: string, content: string) => `<style:${name}>${content}</style:${name}>`;

const withPages = (styles: string, pages: PageStyle[], change: (page: PageStyle, xml: string) => string) =>
  pages
    .flatMap((page, at) => [
      styles.slice(pages[at - 1]?.to ?? 0, page.from),
      change(page, styles.slice(page.from, page.to)),
    ])
    .join("") + styles.slice(pages.at(-1)?.to ?? 0);

/** `styles.xml`, in der jede Seitenvorlage eine Kopfzeile hat, wenn eine andere eine hat; ebenso die Fußzeile. */
export const withOwnAreas = (styles: string): string => {
  const pages = pageStylesIn(styles);
  const kinds = KINDS.filter((kind) => pages.some((page) => areaOf(page, kind) !== undefined));
  return withPages(styles, pages, (page, xml) => {
    const missing = kinds.filter((kind) => areaOf(page, kind) === undefined);
    // Ohne Ende-Tag ist das XML kaputt; dann sagt x2t, was damit ist.
    if (missing.length === 0 || !(xml.endsWith("/>") || xml.endsWith(PAGE_END))) return xml;
    const added = missing.map((kind) => area(kind, EMPTY)).join("");
    return `<style:master-page${page.attributes}>${page.body}${added}${PAGE_END}`;
  });
};

const MARGINS = /<w:pgMar [^>]*>/;
const margin = (margins: string, name: string) => new RegExp(` w:${name}="(\\d+)"`).exec(margins)?.[1];

/**
 * Die Kopf- und Fußzeilen eines Abschnitts der .docx ohne Platz: Der Text beginnt da, wo die Kopfzeile beginnt. So
 * schreibt x2t eine Seite ohne Kopfzeile; eine leere, die jemand haben will, hat Platz.
 */
export const areasWithoutRoom = (section: string): AreaKind[] => {
  const margins = MARGINS.exec(section)?.[0] ?? "";
  const isSame = (edge: string, kind: AreaKind) =>
    margin(margins, edge) !== undefined && margin(margins, edge) === margin(margins, kind);
  return KINDS.filter((kind) => isSame(kind === "header" ? "top" : "bottom", kind));
};

/** Die Engine schreibt in einen leeren Absatz leere Läufe. */
const NOTHING = new RegExp(
  `^(?:<text:p(?=[\\s/>])${ATTRIBUTES}(?:/>|>(?:<text:span(?=[\\s/>])${ATTRIBUTES}/>)*</text:p>))?$`,
);
const layoutName = attribute("style:page-layout-name");
const LAYOUT = /<style:page-layout style:name="([^"]*)"[\s\S]*?<\/style:page-layout>/g;
const elements = (name: string) =>
  new RegExp(`<style:(${name})(?=[\\s/>])[^>]*(?:/>|>[\\s\\S]*?</style:\\1>)`, "g");

/**
 * Was x2t als `styles.xml` geschrieben hat, ohne die leeren unter diesen Kopf- und Fußzeilen (je Seitenvorlage nach
 * ihrem Namen) und ohne den Platz dafür. Eine mit Inhalt bleibt, auch wenn nur die erste oder linke Seite einen hat.
 */
export const withoutAreas = (styles: string, areas: ReadonlyMap<string, AreaKind[]>): string => {
  const pages = pageStylesIn(styles);
  const emptyIn = (page: PageStyle) =>
    (areas.get(page.name) ?? []).filter((kind) =>
      [kind, `${kind}-left`, `${kind}-first`].every((it) => NOTHING.test(areaOf(page, it) ?? "")),
    );
  const layouts = new Map(pages.map((page) => [unquoted(layoutName(page.attributes)), emptyIn(page)]));
  return withPages(styles, pages, (page, xml) =>
    emptyIn(page).reduce((rest, kind) => rest.replace(elements(`${kind}(?:-left|-first)?`), ""), xml),
  ).replace(LAYOUT, (xml, name: string) =>
    (layouts.get(name) ?? []).reduce((rest, kind) => rest.replace(elements(`${kind}-style`), ""), xml),
  );
};
