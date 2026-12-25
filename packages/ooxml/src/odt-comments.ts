import { strFromU8, unzipSync } from "fflate";
import { withParts } from "./repack";

/*
 * x2t schreibt die Kopf- und Fußzeile einer .odt in mehrere Seitenvorlagen, einen Kommentar darin aber nur
 * beim ersten Mal ganz; in den anderen steht bloß sein Ende, falls er eins hat. Mit einem solchen Ende öffnet
 * LibreOffice (24.2 geprüft) die ganze Datei nicht (#476). Der Text benutzt oft gerade eine der anderen: Dort muss der Kommentar stehen, sonst sieht
 * man ihn nicht, und beim nächsten Umwandeln geht seine Stelle verloren.
 */

const STYLES = "styles.xml";
const CONTENT = "content.xml";
/** Eine Seitenvorlage mit Inhalt; eine ohne (`<style:master-page …/>`) hat keine Kommentare. */
const PAGE_STYLE = /<style:master-page [^>]*[^/]>[\s\S]*?<\/style:master-page>/g;
/** Ein Kommentar mit seinem Text, dort wo er anfängt. */
const START = /<office:annotation [^>]*office:name="([^"]*)"[\s\S]*?<\/office:annotation>/g;
const END = /<office:annotation-end [^>]*office:name="([^"]*)"[^>]*\/>/g;
/** Kommentare am Stück, sonst jedes Tag und jeden Text einzeln. */
const PIECE = /<office:annotation[ >][\s\S]*?<\/office:annotation>|<[^>]*>|[^<]+/g;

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

/** Aufbau und Text ohne Kommentare; die Namen der Stile sind in jeder Seitenvorlage andere. */
const outlineOf = (xml: string): string =>
  xml.replace(PIECE, (piece) =>
    piece.startsWith("<office:annotation") ? "" : piece.replace(/^(<\/?[^\s/>]*)[^>]*/, "$1"),
  );

/** Wo in `to` steht, was in `from` an `index` steht; null, wenn die beiden bis dahin verschieden sind. */
const samePlace = (from: string, index: number, to: string): number | null => {
  const before = outlineOf(from.slice(0, index));
  if (!outlineOf(to).startsWith(before)) return null;
  const pieces = to.match(PIECE) ?? [];
  const place = pieces.reduce(
    ({ at, left }, piece) => {
      if (left === 0) return { at, left };
      const length = outlineOf(piece).length;
      return length > left ? { at: at + left, left: 0 } : { at: at + piece.length, left: left - length };
    },
    { at: 0, left: before.length },
  );
  return place.at;
};

/**
 * Ohne Enden, zu denen in der Seitenvorlage kein Anfang steht. Ein Kommentar ohne Ende verliert seinen Namen,
 * wie bei LibreOffice: Mit Namen wartet x2t beim Lesen auf das Ende, und seine Stelle geht verloren.
 */
const withoutLooseEnds = (page: string): string => {
  const namesOf = (pattern: RegExp) => new Set([...page.matchAll(pattern)].map(([, name]) => name));
  const [started, ended] = [namesOf(START), namesOf(END)];
  return page
    .replace(END, (end, name: string) => (started.has(name) ? end : ""))
    .replace(START, (start, name: string) =>
      ended.has(name) ? start : start.replace(/ office:name="[^"]*"/, ""),
    );
};

/** Die Seitenvorlagen, der Kommentar `name` ganz in einer, die der Text benutzt, und sonst nirgends. */
const withCommentWhereUsed = (pages: string[], name: string, isUsed: (page: string) => boolean): string[] => {
  const find = (page: string, pattern: RegExp) =>
    [...page.matchAll(pattern)].find(([, found]) => found === name);
  const home = pages.find((page) => find(page, START));
  const start = home && find(home, START);
  if (!home || !start) return pages;
  const isTwin = (page: string) => (find(home, END) ? find(page, END) : outlineOf(page) === outlineOf(home));
  const target = isUsed(home) ? home : (pages.find((page) => isUsed(page) && isTwin(page)) ?? home);
  return pages.map((page) => {
    if (page === target && page === home) return page;
    if (page === target) {
      const end = find(page, END)?.index ?? page.length;
      const at = Math.min(samePlace(home, start.index, page) ?? end, end);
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
    if (!styles.includes("<office:annotation")) return odt;
    const repaired = repairStyles(styles, read(CONTENT));
    return repaired === styles ? odt : withParts(odt, { [STYLES]: repaired });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .odt could not be made readable for other programs.", error);
    return odt;
  }
};
