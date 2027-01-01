import { ATTRIBUTES, attribute, unquoted } from "./odt-tags";

const STYLE = new RegExp(`<style:style(?=\\s)(${ATTRIBUTES})>`, "g");
const PAGE_STYLE = new RegExp(`<style:master-page(?=\\s)(${ATTRIBUTES})>`, "g");
/** Was eine Seitenvorlage beginnen kann, dazu Rahmen. */
const BLOCK = new RegExp(`<(/?)(text:p|text:h|table:table|draw:frame)(?=[\\s/>])(${ATTRIBUTES})>`, "g");
const DELETED_END = "</text:tracked-changes>";
/** So tief folgen wir Eltern und Folgevorlagen; mehr hat kein echter Text. */
const MAX_DEPTH = 10;

const styleName = attribute("style:name");
const familyName = attribute("style:family");
const parentName = attribute("style:parent-style-name");
const pageName = attribute("style:master-page-name");
const nextName = attribute("style:next-style-name");
const blockStyle = attribute("(?:text|table):style-name");

/** Eine Formatvorlage; `page` "" heißt ausdrücklich keine Seitenvorlage. */
type Style = { page: string | undefined; parent: string };
export type Styles = ReadonlyMap<string, Style>;

/** Namen gelten nur je Familie: Eine Zeichenvorlage darf heißen wie eine Absatzvorlage. */
export const keyOf = (family = "", name = "") => `${family} ${name}`;

/** Die Seitenvorlage, die ein Absatz mit dieser Formatvorlage beginnt, auch von ihren Eltern. */
export const pageOf = (styles: Styles, key: string, depth = 0): string | undefined => {
  const style = depth > MAX_DEPTH ? undefined : styles.get(key);
  return style?.page ?? (style && pageOf(styles, style.parent, depth + 1));
};

/** Bei welcher Vorlage der Text von `page` aus bleibt; `undefined`, wenn sie im Kreis aufeinander folgen. */
const lastFrom = (nextOf: (page: string) => string, page: string, depth = 0): string | undefined => {
  const next = nextOf(page);
  if (next === page) return page;
  return depth > MAX_DEPTH ? undefined : lastFrom(nextOf, next, depth + 1);
};

/** Die Formatvorlagen aus `styles.xml` und `content.xml`, nach `keyOf`. */
export const stylesIn = (content: string, styles: string): Styles => {
  const styleOf = new Map<string, Style>();
  for (const xml of [styles, content])
    for (const [, attributes = ""] of xml.matchAll(STYLE)) {
      const family = unquoted(familyName(attributes));
      styleOf.set(keyOf(family, unquoted(styleName(attributes))), {
        page: unquoted(pageName(attributes)),
        parent: keyOf(family, unquoted(parentName(attributes))),
      });
    }
  return styleOf;
};

/**
 * Ob der Text zu einer Seitenvorlage zurückkehren kann, etwa hoch, quer, hoch. x2t macht daraus mehrere Abschnitte mit
 * derselben Kopf- und Fußzeile, auch nach einem bloßen Seitenumbruch. Wo genau, ist von hier nicht sicher zu sagen.
 * Nein heißt es deshalb nur, wenn der Text mit einer Vorlage beginnt, etwa der für die Titelseite, und dann bei der
 * bleibt, die am Ende auf sie folgt.
 */
export const canReturnToPageStyle = (content: string, styles: string): boolean => {
  const styleOf = stylesIn(content, styles);
  const following = new Map(
    [...styles.matchAll(PAGE_STYLE)].map(([, attributes = ""]) => [
      unquoted(styleName(attributes)) ?? "",
      unquoted(nextName(attributes)),
    ]),
  );
  // Ohne Angabe beginnt x2t mit der ersten der Datei. Folgt auf eine Vorlage keine, geht es bei einem Umbruch zu
  // „Standard“; so heißt sie in LibreOffice immer.
  const first = [...following.keys()][0] ?? "";
  const fallback = following.has("Standard") ? "Standard" : first;
  const nextOf = (page: string) => following.get(page) || fallback;

  const frames: string[] = [];
  const last: string[] = [];
  const text = content.slice(Math.max(content.lastIndexOf(DELETED_END), 0));
  for (const [, closing, tag = "", attributes = ""] of text.matchAll(BLOCK)) {
    if (tag === "draw:frame") {
      if (closing) frames.pop();
      else if (!attributes.endsWith("/")) frames.push(tag);
    }
    // LibreOffice schreibt einen Rahmen an der Seite vor den ersten Absatz; mit ihm beginnt der Text nicht.
    if (closing || tag === "draw:frame" || (frames.length > 0 && last.length === 0)) continue;
    const family = tag === "table:table" ? "table" : "paragraph";
    const key = keyOf(family, unquoted(blockStyle(attributes)));
    const page = pageOf(styleOf, key);
    if (last.length > 0) {
      if (page && page !== last[0]) return true;
      continue;
    }
    const end = lastFrom(nextOf, page && following.has(page) ? page : first);
    // Eine von den Eltern übergeht x2t am Anfang manchmal; dann muss es auch von der ersten aus stimmen.
    const isInherited = page !== styleOf.get(key)?.page;
    if (end === undefined || (isInherited && lastFrom(nextOf, first) !== end)) return true;
    last.push(end);
  }
  return false;
};
