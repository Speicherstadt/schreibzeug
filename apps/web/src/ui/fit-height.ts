/** Wie hoch ein Menü sein darf, das nicht ganz zu sehen wäre: Es scrollt dann selbst, statt die Seite zu schieben. */

/** So viel Luft bleibt zwischen einem gekürzten oder verschobenen Menü und dem Rand. */
export const EDGE = 8;

/** Ein Eintrag, vom oberen Rand des Menüs gemessen: sein Ende und wo ein Schnitt mitten durch Bild oder Text geht. */
type Entry = { bottom: number; cuts: number[] };

type Content = { height: number; entries: Entry[] };

/** Das Ende des Menüs schiebt die Seite nicht, und der Fokusring eines Eintrags bleibt zu sehen. */
const SCROLLS = {
  overflowY: "auto",
  overscrollBehavior: "contain",
  scrollPaddingBlock: "0.5rem",
  scrollbarGutter: "stable",
};
export const FREE = {
  maxHeight: "",
  overflowY: "",
  overscrollBehavior: "",
  scrollPaddingBlock: "",
  scrollbarGutter: "",
};

/** Die erste Zeile des Textes: Zwischen zwei Zeilen geschnitten, sähe ein Eintrag vollständig aus. */
const firstLineOf = (entry: HTMLElement): DOMRect | undefined => {
  const text = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT).nextNode();
  if (!text) return undefined;
  const range = document.createRange();
  range.selectNodeContents(text);
  return range.getClientRects()[0];
};

/** Misst das ungekürzte Menü. */
export const measure = (panel: HTMLElement): Content => {
  const { top, height } = panel.getBoundingClientRect();
  const entries = [...panel.querySelectorAll("button")].map((entry) => {
    const box = entry.getBoundingClientRect();
    const seen = [entry.querySelector("img")?.getBoundingClientRect(), firstLineOf(entry)].filter(
      (part) => part !== undefined,
    );
    const cuts = (seen.length > 0 ? seen : [box]).map((part) => part.top + part.height / 2 - top);
    return { bottom: box.bottom - top, cuts };
  });
  return { height, entries };
};

/**
 * Wo ein Menü endet, für das nur `room` da ist: mitten in einem Eintrag, denn ohne sichtbare Scrollleiste, wie am
 * Handy, zeigt nur das, dass es weitergeht. Mindestens ein Eintrag ist ganz zu sehen; passt nicht einmal der, `null`.
 */
export const endOf = (room: number, entries: Entry[]): number | null => {
  const least = (entries[0]?.bottom ?? 0) + EDGE;
  if (room < least) return null;
  const cuts = entries.flatMap((entry) => entry.cuts).filter((cut) => cut >= least && cut <= room);
  return cuts.length > 0 ? Math.max(...cuts) : room;
};

/**
 * Kürzt das Menü, wenn `room` nicht reicht. `false`, wenn so wenig Platz ist, dass kein Eintrag ganz zu sehen wäre:
 * Dann bleibt es, wie es ist, und die Seite dahinter scrollt.
 */
export const limitHeight = (panel: HTMLElement, { height, entries }: Content, room: number): boolean => {
  Object.assign(panel.style, FREE);
  panel.style.removeProperty("--scrollbar");
  if (height <= room) return true;
  const end = endOf(room - EDGE, entries);
  if (end === null) return false;
  Object.assign(panel.style, SCROLLS, { maxHeight: `${end}px` });
  // Den Platz der Scrollleiste zieht die Liste von ihrer Breite ab (menu.tsx), sonst scrollte sie auch quer.
  const bar = panel.offsetWidth - panel.clientWidth - 2 * panel.clientLeft;
  panel.style.setProperty("--scrollbar", `${bar}px`);
  return true;
};
