import { edited } from "./comment-marks";
import { area, areaOf, EMPTY, type PageStyle, pageStylesIn } from "./odt-page-areas";
import { keyOf, pageOf, type Styles, stylesIn } from "./odt-page-styles";
import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";

/*
 * Titelseiten, deren Text ohne Seitenumbruch weiterläuft (#647). In LibreOffice folgt dann auf die Seitenvorlage der
 * Titelseite die nächste (`style:next-style-name`), und beim Speichern vermerkt es, wo die Seite endete
 * (`text:soft-page-break`). Dort wechselt x2t die Vorlage, zählt den Abschnitt bis dahin aber schon zur nächsten (core
 * OdfFile/Reader/Format/text_elements.cpp, `soft_page_break::docx_convert`): Die Kopfzeile der Titelseite ist weg.
 *
 * Eine .docx kennt dafür „erste Seite anders“. So kommt die Titelseite an: ein Abschnitt mit der Kopfzeile der
 * Folgeseiten und der eigenen auf der ersten. Ein Abschnitt, der an der Marke endet, wäre ein fester Umbruch mitten im
 * Text; im Editor bricht er anders um, und dahinter bliebe eine fast leere Seite.
 */

/** Die beiden Teile einer .odt, in denen Text und Vorlagen stehen. */
export type OdtParts = { content: string; styles: string };

const CONTENT_STYLES_END = "</office:automatic-styles>";
const PAGE_STYLES_END = "</office:master-styles>";
/** So viele Zeichen kommen höchstens dazu; die Datei kann von Fremden sein. */
const MAX_ADDED = 1_000_000;
/** So beginnen die Namen der neuen Vorlagen; hat die Datei schon so einen, bleibt sie, wie sie ist. */
const NEW_NAME = "kopie-titelseite-";

const TAG = new RegExp(
  `<(/?)(text:p|text:h|table:table|draw:frame|text:soft-page-break)(?=[\\s/>])(${ATTRIBUTES})>`,
  "g",
);
const STYLE_TAG = new RegExp(`<style:(style|default-style|paragraph-properties)(?=\\s)(${ATTRIBUTES})>`, "g");
const STYLE_END = "</style:style>";
const DELETED_END = "</text:tracked-changes>";

const nextName = attribute("style:next-style-name");
const styleName = attribute("style:name");
const familyName = attribute("style:family");
const blockStyle = attribute("(?:text|table):style-name");
const breakBefore = attribute("fo:break-before");

/** Ein Tag mit anderen Werten für diese Attribute. */
const withAttributes = (attributes: string, values: Record<string, string>): string => {
  // Ein Leerzeichen genügt: Mit `\s+` suchte es bei vielen von jedem aus noch einmal bis zum Ende.
  const kept = [...attributes.matchAll(/\s([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g)].filter(
    ([, name = ""]) => !Object.hasOwn(values, name),
  );
  const changed = Object.entries(values).map(([name, value]) => ` ${name}="${value}"`);
  return [...kept.map(([, name, value]) => ` ${name}=${value}`), ...changed].join("");
};

/** Die Formatvorlagen, vor denen eine neue Seite beginnt, ohne eigene Seitenvorlage. */
const breakingStyles = ({ content, styles }: OdtParts): ReadonlySet<string> => {
  const breaking = new Set<string>();
  for (const xml of [styles, content]) {
    const last: string[] = [];
    for (const [, tag, attributes = ""] of xml.matchAll(STYLE_TAG))
      if (tag === "default-style") last.pop();
      else if (tag === "style")
        last[0] = keyOf(unquoted(familyName(attributes)), unquoted(styleName(attributes)));
      else if (last[0] !== undefined && unquoted(breakBefore(attributes)) === "page") breaking.add(last[0]);
  }
  return breaking;
};

const AREAS = ["header", "footer"];
const hasFirst = (page: PageStyle) => AREAS.some((it) => areaOf(page, `${it}-first`) !== undefined);

/** Zu jeder Titelseite die Vorlage, die auf sie folgt und dann bleibt. */
const titlePagesIn = (styles: string): ReadonlyMap<string, { title: PageStyle; following: PageStyle }> => {
  const pages = new Map(pageStylesIn(styles).map((page) => [page.name, page]));
  const nextOf = (page: PageStyle) => unquoted(nextName(page.attributes)) || page.name;
  return new Map(
    [...pages.values()].flatMap((title) => {
      const following = pages.get(nextOf(title));
      const isTitle =
        following &&
        following !== title &&
        nextOf(following) === following.name &&
        !following.name.includes('"') &&
        !hasFirst(title) &&
        !hasFirst(following) &&
        AREAS.some((it) => areaOf(title, it) !== undefined || areaOf(following, it) !== undefined);
      return isTitle ? [[title.name, { title, following }] as const] : [];
    }),
  );
};

/** Die Folgeseiten als Seitenvorlage, mit der Titelseite als anderer erster. */
const withFirstPage = (name: string, title: PageStyle, following: PageStyle): string => {
  const areas = AREAS.flatMap((it) => {
    const [first, others] = [areaOf(title, it), areaOf(following, it)];
    if (first === undefined && others === undefined) return [];
    const left = areaOf(following, `${it}-left`);
    return [
      area(it, others ?? EMPTY),
      ...(left === undefined ? [] : [area(`${it}-left`, left)]),
      area(`${it}-first`, first ?? EMPTY),
    ];
  });
  // Nach einem festen Umbruch geht es mit der Vorlage der Folgeseiten weiter.
  const attributes = withAttributes(following.attributes, {
    "style:name": name,
    "style:display-name": name,
    "style:next-style-name": following.name,
  });
  return `<style:master-page${attributes}>${areas.join("")}</style:master-page>`;
};

type Edit = { at: number; skip: number; text: string };
type Block = { at: number; name: string; attributes: string };
/** Eine Titelseite im Text: der Absatz, mit dem sie beginnt, und die Marken, an denen ihr Text weiterläuft. */
type Title = { block: Block; page: string; marks: Edit[] };

/** Die Seitenvorlage, die ein Absatz oder eine Tabelle beginnt; "" heißt nur ein Umbruch, `undefined` nichts davon. */
const startsIn = (parts: OdtParts, known: Styles) => {
  const breaking = breakingStyles(parts);
  const breaks = (key: string, depth = 0): boolean =>
    breaking.has(key) || (depth < 10 && known.has(key) && breaks(known.get(key)?.parent ?? "", depth + 1));
  return (name: string, attributes: string): string | undefined => {
    const key = keyOf(name === "table:table" ? "table" : "paragraph", unquoted(blockStyle(attributes)));
    return pageOf(known, key) || (breaks(key) ? "" : undefined);
  };
};

const titlesIn = (parts: OdtParts, known: Styles, isTitle: (page: string) => boolean): Title[] => {
  const startOf = startsIn(parts, known);
  const titles: Title[] = [];
  // Die Titelseite, auf der wir gerade sind.
  const current: Title[] = [];
  const frames: string[] = [];
  const begin = Math.max(parts.content.lastIndexOf(DELETED_END), 0);
  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of parts.content.matchAll(TAG)) {
    if (index < begin) continue;
    if (name === "text:soft-page-break") current[0]?.marks.push({ at: index, skip: tag.length, text: "" });
    else if (name === "draw:frame") {
      if (closing) frames.pop();
      else if (!attributes.endsWith("/")) frames.push(tag);
    } else if (!closing && frames.length === 0) {
      const page = startOf(name, attributes);
      if (page === undefined) continue;
      current.pop();
      if (!page || !isTitle(page)) continue;
      const title = { block: { at: index, name, attributes }, page, marks: [] };
      current.push(title);
      titles.push(title);
    }
  }
  return titles.filter(({ marks }) => marks.length > 0);
};

/** Die Formatvorlage des Absatzes unter neuem Namen, mit der die Seitenvorlage `page` beginnt. */
const styleFor = (
  content: string,
  { tags, lastEnd }: { tags: ReadonlyMap<string, RegExpMatchArray>; lastEnd: number },
  block: Block,
  name: string,
) => {
  const family = block.name === "table:table" ? "table" : "paragraph";
  const style = unquoted(blockStyle(block.attributes)) ?? "";
  const own = { "style:name": name, "style:master-page-name": name };
  const found = tags.get(keyOf(family, style));
  if (style.includes('"')) return undefined;
  // Aus styles.xml: Darauf kann eine neue beruhen.
  if (!found)
    return `<style:style${withAttributes("", { ...own, "style:family": family, "style:parent-style-name": style })}/>`;
  const { 0: tag, 2: attributes = "", index = 0 } = found;
  if (attributes.endsWith("/")) return `<style:style${withAttributes(attributes, own)}/>`;
  const start = index + tag.length;
  // Fehlt das Ende überall, sucht das nur einmal; sonst zählt, was dazwischen steht, zu MAX_ADDED.
  const end = start > lastEnd ? -1 : content.indexOf(STYLE_END, start);
  return end < 0
    ? undefined
    : `<style:style${withAttributes(attributes, own)}>${content.slice(start, end)}${STYLE_END}`;
};

/**
 * Die beiden Teile, in denen jede Titelseite, deren Text weiterläuft, die andere erste Seite ihres Abschnitts ist;
 * dieselben, wenn es keine gibt. Jede bekommt eine eigene Seitenvorlage: x2t fasst gleiche zusammen, und ein neues
 * Kapitel begänne nicht mehr auf einer neuen Seite.
 */
export const withTitlePages = (parts: OdtParts): OdtParts => {
  const { content, styles } = parts;
  if (!content.includes("<text:soft-page-break")) return parts;
  const pages = titlePagesIn(styles);
  if (pages.size === 0 || [content, styles].some((xml) => xml.includes(`"${NEW_NAME}`))) return parts;
  const titles = titlesIn(parts, stylesIn(content, styles), (page) => pages.has(page));
  const tags = new Map(
    [...content.matchAll(STYLE_TAG)]
      .filter(([, tag]) => tag === "style")
      .map((found) => {
        const [, , attributes = ""] = found;
        return [keyOf(unquoted(familyName(attributes)), unquoted(styleName(attributes))), found] as const;
      }),
  );
  const known = { tags, lastEnd: content.lastIndexOf(STYLE_END) };
  const added = { pages: [] as string[], styles: [] as string[], edits: [] as Edit[], length: 0 };
  for (const { block, page, marks } of titles) {
    const name = `${NEW_NAME}${added.pages.length + 1}`;
    const style = styleFor(content, known, block, name);
    const found = pages.get(page);
    if (style === undefined || !found) continue;
    const newPage = withFirstPage(name, found.title, found.following);
    added.length += style.length + newPage.length;
    if (added.length > MAX_ADDED) return parts;
    added.pages.push(newPage);
    added.styles.push(style);
    const skip = `<${block.name}${block.attributes}>`.length;
    const own = { [block.name === "table:table" ? "table:style-name" : "text:style-name"]: name };
    const end = block.attributes.endsWith("/") ? "/>" : ">";
    added.edits.push(
      { at: block.at, skip, text: `<${block.name}${withAttributes(block.attributes, own)}${end}` },
      ...marks,
    );
  }
  const isWritable = content.includes(CONTENT_STYLES_END) && styles.includes(PAGE_STYLES_END);
  if (added.pages.length === 0 || !isWritable) return parts;
  return {
    content: edited(content, added.edits).replace(
      CONTENT_STYLES_END,
      () => added.styles.join("") + CONTENT_STYLES_END,
    ),
    styles: styles.replace(PAGE_STYLES_END, () => added.pages.join("") + PAGE_STYLES_END),
  };
};

/**
 * Der Text ohne die Marken auf Seiten, denen dieselbe Vorlage folgt. Steht die ausdrücklich da (`withOwnAreas`), endete
 * für x2t an jeder ein Abschnitt, und der Editor begänne dort eine neue Seite.
 */
export const withoutPageMarks = (parts: OdtParts): string => {
  const pages = pageStylesIn(parts.styles);
  const next = new Map(pages.map(({ name, attributes }) => [name, unquoted(nextName(attributes)) || name]));
  const startOf = startsIn(parts, stylesIn(parts.content, parts.styles));
  // Die Vorlage der Seite, auf der wir gerade sind; ohne Angabe beginnt der Text mit der ersten.
  const current = [pages[0]?.name ?? ""];
  const turn = () => next.get(current[0] ?? "") ?? "";
  const frames: string[] = [];
  const marks: Edit[] = [];
  for (const { 0: tag, 1: closing, 2: name = "", 3: attributes = "", index } of parts.content.matchAll(TAG))
    if (name === "text:soft-page-break") {
      if (turn() === current[0]) marks.push({ at: index, skip: tag.length, text: "" });
      else current[0] = turn();
    } else if (name === "draw:frame") {
      if (closing) frames.pop();
      else if (!attributes.endsWith("/")) frames.push(tag);
    } else if (!closing && frames.length === 0) {
      const page = startOf(name, attributes);
      if (page !== undefined) current[0] = page || turn();
    }
  return edited(parts.content, marks);
};
