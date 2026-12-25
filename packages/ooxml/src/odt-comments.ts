import { strFromU8, unzipSync } from "fflate";
import { withParts } from "./repack";

/*
 * x2t schreibt die Kopf- und Fußzeile einer .odt in mehrere Seitenvorlagen, einen Kommentar darin aber nur
 * beim ersten Mal ganz; in den anderen steht bloß sein Ende. LibreOffice (24.2 geprüft) öffnet dann die ganze
 * Datei nicht (#476). Der Text benutzt oft gerade eine der anderen: Dort muss der Kommentar stehen, sonst sieht
 * man ihn nicht, und beim nächsten Umwandeln geht seine Stelle verloren.
 */

const STYLES = "styles.xml";
const CONTENT = "content.xml";
/** Eine Seitenvorlage mit Inhalt; eine ohne (`<style:master-page …/>`) hat keine Kommentare. */
const PAGE_STYLE = /<style:master-page [^>]*[^/]>[\s\S]*?<\/style:master-page>/g;
/** Ein Kommentar mit seinem Text, dort wo er anfängt. */
const START = /<office:annotation [^>]*office:name="([^"]*)"[\s\S]*?<\/office:annotation>/g;
const END = /<office:annotation-end [^>]*office:name="([^"]*)"[^>]*\/>/g;
/** Kommentare am Stück, sonst jedes Tag einzeln. */
const TAG = /<office:annotation [\s\S]*?<\/office:annotation>|<[^>]*>/g;
const isComment = (tag: string) => tag.startsWith("<office:annotation");
const nameOf = (tag: string) => /^<\/?[^\s/>]*/.exec(tag)?.[0];

/** Die Namen der Seitenvorlagen, die der Text benutzt, auch die, die auf eine benutzte folgen. */
const usedPageStyles = (content: string, styles: string): Set<string | undefined> => {
  const nextOf = new Map(
    [...styles.matchAll(/<style:master-page [^>]*>/g)].map(([tag]) => [
      / style:name="([^"]*)"/.exec(tag)?.[1],
      / style:next-style-name="([^"]*)"/.exec(tag)?.[1],
    ]),
  );
  const withNext = (used: Set<string | undefined>): Set<string | undefined> => {
    const more = new Set([...used, ...[...used].map((name) => nextOf.get(name))]);
    return more.size === used.size ? used : withNext(more);
  };
  return withNext(
    new Set([...content.matchAll(/style:master-page-name="([^"]+)"/g)].map(([, name]) => name)),
  );
};

/** Wo in `to` die Stelle ist, die in `from` an `index` steht; `end`, wenn die beiden bis dahin verschieden sind. */
const samePlace = (from: string, index: number, to: string, end: number): number => {
  const tagsBefore = (xml: string) => [...xml.matchAll(TAG)].filter(([tag]) => !isComment(tag));
  const before = tagsBefore(from.slice(0, index));
  const there = tagsBefore(to).slice(0, before.length);
  const isSame = before.every(([tag], at) => nameOf(tag) === nameOf(there[at]?.[0] ?? ""));
  const last = there.at(-1);
  return isSame && last ? Math.min(last.index + last[0].length, end) : end;
};

/** Ohne Enden, zu denen in der Seitenvorlage kein Anfang steht. */
const withoutLooseEnds = (page: string): string => {
  const started = new Set([...page.matchAll(START)].map(([, name]) => name));
  return page.replace(END, (end, name: string) => (started.has(name) ? end : ""));
};

/** Die Seitenvorlagen, der Kommentar `name` ganz in einer, die der Text benutzt, und sonst nirgends. */
const withCommentWhereUsed = (pages: string[], name: string, isUsed: (page: string) => boolean): string[] => {
  const find = (page: string, pattern: RegExp) =>
    [...page.matchAll(pattern)].find(([, found]) => found === name);
  const home = pages.find((page) => find(page, START));
  const start = home && find(home, START);
  if (!home || !start) return pages;
  const target = isUsed(home) ? home : (pages.find((page) => isUsed(page) && find(page, END)) ?? home);
  return pages.map((page) => {
    if (page === target && page === home) return page;
    const end = find(page, END);
    if (page === target && end) {
      const at = samePlace(home, start.index, page, end.index);
      return page.slice(0, at) + start[0] + page.slice(at);
    }
    return page
      .replace(START, (tag, found) => (found === name ? "" : tag))
      .replace(END, (tag, found) => (found === name ? "" : tag));
  });
};

const repairStyles = (styles: string, content: string): string => {
  const used = usedPageStyles(content, styles);
  const isUsed = (page: string) => used.has(/ style:name="([^"]*)"/.exec(page)?.[1]);
  const pages = [...styles.matchAll(PAGE_STYLE)].map(([page]) => page);
  // Von hinten, damit bei mehreren an einer Stelle der erste vorn bleibt.
  const names = [...pages.join("").matchAll(START)].map(([, name = ""]) => name).reverse();
  const repaired = names
    .reduce((all, name) => withCommentWhereUsed(all, name, isUsed), pages)
    .map(withoutLooseEnds);
  return [...styles.matchAll(PAGE_STYLE)].reduceRight(
    (xml, { 0: page, index }, at) =>
      xml.slice(0, index) + (repaired[at] ?? page) + xml.slice(index + page.length),
    styles,
  );
};

/** Die .odt, in der jeder Kommentar in Kopf- und Fußzeilen ganz ist und zu sehen; sonst dieselben Bytes. */
export const repairOdtComments = (odt: Uint8Array): Uint8Array => {
  try {
    const read = (part: string) =>
      strFromU8(unzipSync(odt, { filter: ({ name }) => name === part })[part] ?? new Uint8Array());
    const styles = read(STYLES);
    if (!styles.includes("<office:annotation-end ")) return odt;
    const repaired = repairStyles(styles, read(CONTENT));
    return repaired === styles ? odt : withParts(odt, { [STYLES]: repaired });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .odt could not be made readable for other programs.", error);
    return odt;
  }
};
