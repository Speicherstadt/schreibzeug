import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";

const STYLE = new RegExp(`<style:style(?=\\s)(${ATTRIBUTES})>`, "g");
const PAGE_STYLE = new RegExp(`<style:master-page(?=\\s)(${ATTRIBUTES})>`, "g");
/** Was eine Seitenvorlage beginnen kann. */
const BLOCK = new RegExp(`<(?:text:p|text:h|table:table)(?=[\\s/>])(${ATTRIBUTES})>`, "g");
const DELETED_END = "</text:tracked-changes>";
/** So tief folgen wir Eltern und Folgevorlagen; mehr hat kein echter Text. */
const MAX_DEPTH = 10;

const styleName = attribute("style:name");
const parentName = attribute("style:parent-style-name");
const pageName = attribute("style:master-page-name");
const nextName = attribute("style:next-style-name");
const blockStyle = attribute("(?:text|table):style-name");

type Style = { page: string | undefined; parent: string | undefined };

/** Die Seitenvorlage, die ein Absatz mit dieser Formatvorlage beginnt, auch von ihren Eltern; "" heißt keine. */
const pageOf = (styles: Map<string, Style>, name: string | undefined, depth = 0): string | undefined => {
  const style = name === undefined || depth > MAX_DEPTH ? undefined : styles.get(name);
  return style?.page ?? (style && pageOf(styles, style.parent, depth + 1));
};

/** Die Vorlage und die, die auf sie folgen, bis eine wiederkommt. */
const withFollowing = (nextOf: Map<string, string | undefined>, pages: string[]): string[] => {
  const last = pages.at(-1) ?? "";
  const next = nextOf.get(last);
  if (!next || next === last || pages.length > MAX_DEPTH) return pages;
  return pages.includes(next) ? [...pages, next] : withFollowing(nextOf, [...pages, next]);
};

/**
 * Die Seitenvorlagen, zu denen der Text nach einer anderen zurückkehrt, etwa hoch, quer, hoch. x2t macht daraus
 * mehrere Abschnitte mit derselben Kopf- und Fußzeile. Im Zweifel nennt es eine zu viel.
 */
export const repeatedPageStyles = (content: string, styles: string): Set<string> => {
  const styleOf = new Map<string, Style>();
  for (const xml of [styles, content])
    for (const [, attributes = ""] of xml.matchAll(STYLE))
      styleOf.set(unquoted(styleName(attributes)) ?? "", {
        page: unquoted(pageName(attributes)),
        parent: unquoted(parentName(attributes)),
      });
  const nextOf = new Map(
    [...styles.matchAll(PAGE_STYLE)].map(([, attributes = ""]) => [
      unquoted(styleName(attributes)) ?? "",
      unquoted(nextName(attributes)),
    ]),
  );
  // Ohne Angabe beginnt der Text mit „Standard“, so heißt sie in LibreOffice immer.
  const first = nextOf.has("Standard") ? "Standard" : [...nextOf.keys()][0];
  const visited: string[] = [];
  const seen = new Set<string>();
  const repeated = new Set<string>();
  const text = content.slice(Math.max(content.lastIndexOf(DELETED_END), 0));
  for (const [, attributes = ""] of text.matchAll(BLOCK)) {
    const page =
      pageOf(styleOf, unquoted(blockStyle(attributes))) || (visited.length === 0 ? first : undefined);
    for (const name of page ? withFollowing(nextOf, [page]) : []) {
      if (name === visited.at(-1)) continue;
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
      visited.push(name);
    }
  }
  return repeated;
};
