import type { Stroke } from "@schreibzeug/editor-core";
import scriptSimplex from "./script-simplex.jhf?raw";

/**
 * Die Striche der Buchstaben: „Script Simplex“ von A. V. Hershey (script-simplex.jhf, dort Herkunft und
 * Bedingungen) für ASCII, dazu eigene Zeichnungen für Akzente und die Buchstaben, die sich nicht aus
 * Buchstabe und Akzent zusammensetzen. Einheiten der Schrift, y nach unten: Kleinbuchstaben von 0 bis
 * zur Grundlinie 9, Großbuchstaben ab −12.
 */

/** Ein Zeichen: von `left` bis `right` reicht sein Platz in der Zeile. */
export type Glyph = { left: number; right: number; strokes: Stroke[] };

const FIRST_CHARACTER = 32;

/**
 * Eine Zeile im Format von James Hurt (hershey-fonts.notes): Nummer in Spalte 0 bis 4, Zahl der
 * Punktepaare in 5 bis 7, dann linker und rechter Rand und die Punkte, je Koordinate ein Zeichen relativ
 * zu „R“; das Paar „ R“ hebt den Stift.
 */
const glyphOf = (line: string): Glyph => {
  const data = line.slice(8);
  const at = (index: number) => data.charCodeAt(index) - "R".charCodeAt(0);
  const pairs = Array.from({ length: data.length / 2 - 1 }, (_, index) => 2 * index + 2);
  const lifts = pairs.filter((index) => data.slice(index, index + 2) === " R");
  const strokes = [0, ...lifts].map((start, nth) =>
    pairs
      .filter((index) => index > start && index < (lifts[nth] ?? data.length))
      .map((index) => ({ x: at(index), y: at(index + 1) })),
  );
  return { left: at(0), right: at(1), strokes: strokes.filter((stroke) => stroke.length > 0) };
};

/** An dieser Stelle der Tabelle steht ein Pfeil nach oben, kein Zirkumflex. */
const NOT_ASCII = "^";

const ascii = new Map(
  scriptSimplex
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .slice(0, 127 - FIRST_CHARACTER)
    .map((line, index) => [String.fromCharCode(FIRST_CHARACTER + index), glyphOf(line)] as const)
    .filter(([character]) => character !== NOT_ASCII),
);

const letter = (character: string): Glyph => {
  const glyph = ascii.get(character);
  if (!glyph) throw new Error(`„${character}“ fehlt in script-simplex.jhf.`); // i18n-ignore
  return glyph;
};

const line = (...points: [number, number][]): Stroke => points.map(([x, y]) => ({ x, y }));

const withStrokes = (glyph: Glyph, ...strokes: Stroke[]): Glyph => ({
  ...glyph,
  strokes: [...glyph.strokes, ...strokes],
});

/** i und j ohne Punkt; er ist ihr erster Strich. */
const dotless = (character: "i" | "j"): Glyph => {
  const glyph = letter(character);
  return { ...glyph, strokes: glyph.strokes.slice(1) };
};

const moved = (strokes: Stroke[], dx: number, dy: number): Stroke[] =>
  strokes.map((stroke) => stroke.map(({ x, y }) => ({ x: x + dx, y: y + dy })));

/** Zwei Buchstaben als einer, enger als nebeneinander. */
const ligature = (first: Glyph, second: Glyph, overlap: number): Glyph => {
  const shift = first.right - second.left - overlap;
  return {
    left: first.left,
    right: second.right + shift,
    strokes: [...first.strokes, ...moved(second.strokes, shift, 0)],
  };
};

const SHARP_S: Glyph = {
  left: -8,
  right: 9,
  strokes: [
    line([-8, 9], [-5, 6], [-2, 0], [0, -7], [2, -11], [4, -12], [6, -11], [6, -8], [4, -5], [1, -3]),
    line([1, -3], [4, -2], [6, 1], [6, 5], [4, 8], [1, 9], [-1, 8]),
    line([-2, 0], [-4, 9]),
  ],
};

/** Das kroatische Đ und das isländische Ð sehen gleich aus. */
const BARRED_D = withStrokes(letter("D"), line([-7, -1], [4, -1]));

/** Buchstaben, die Unicode nicht in Buchstabe und Akzent zerlegt. */
const drawn = new Map<string, Glyph>([
  // Der Mittelpunkt in katalanischen Namen (Gal·la).
  ["·", { left: -3, right: 3, strokes: [line([0, 2], [0, 1], [1, 1], [1, 2], [0, 2])] }],
  ["ß", SHARP_S], // i18n-ignore
  ["ẞ", SHARP_S],
  ["ı", dotless("i")],
  ["ł", withStrokes(letter("l"), line([-4, 1], [4, -4]))],
  ["Ł", withStrokes(letter("L"), line([-6, 1], [3, -4]))],
  ["đ", withStrokes(letter("d"), line([2, -7], [11, -7]))],
  ["Đ", BARRED_D],
  ["ħ", withStrokes(letter("h"), line([-4, -7], [5, -7]))],
  ["Ħ", withStrokes(letter("H"), line([-6, -7], [11, -7]))],
  ["ø", withStrokes(letter("o"), line([-5, 11], [4, -2]))],
  ["Ø", withStrokes(letter("O"), line([-8, 11], [8, -14]))],
  ["æ", ligature(letter("a"), letter("e"), 3)],
  ["Æ", ligature(letter("A"), letter("E"), 6)],
  ["œ", ligature(letter("o"), letter("e"), 3)],
  ["Œ", ligature(letter("O"), letter("E"), 6)],
  ["ð", withStrokes(letter("o"), line([2, 2], [2, -3], [0, -8], [-3, -12]), line([-4, -6], [3, -10]))],
  ["Ð", BARRED_D],
  ["þ", withStrokes(letter("p"), line([-1, 2], [3, -12]))],
  [
    "Þ",
    {
      left: -8,
      right: 10,
      strokes: [line([1, -12], [-5, 9]), line([0, -7], [5, -7], [8, -5], [8, -1], [5, 2], [1, 3], [-3, 3])],
    },
  ],
]);

/** Was Handy und Textprogramm statt ' " - und Leerzeichen einsetzen. */
const SAME_AS: Record<string, string> = {
  "’": "'",
  "‘": "'",
  "“": '"', // i18n-ignore
  "”": '"',
  "„": '"', // i18n-ignore
  "–": "-",
  "—": "-",
  "‐": "-",
  "\u2011": "-",
};

/** Akzente über dem Buchstaben, um x = 0; ihr unteres Ende liegt bei y = 0. */
const ABOVE: Record<string, Stroke[]> = {
  "\u0300": [line([-2, -4], [1, 0])],
  "\u0301": [line([2, -4], [-1, 0])],
  "\u0302": [line([-3, 0], [0, -4], [3, 0])],
  "\u0303": [line([-4, 0], [-3, -2], [-1, -3], [1, -1], [3, -1], [4, -3])],
  "\u0304": [line([-3, -1], [4, -1])],
  "\u0306": [line([-3, -4], [-2, -1], [0, 0], [2, -1], [3, -4])],
  "\u0307": [line([0, -1], [0, -2], [1, -2], [1, -1], [0, -1])],
  "\u0308": [
    line([-3, -1], [-3, -2], [-2, -2], [-2, -1], [-3, -1]),
    line([2, -1], [2, -2], [3, -2], [3, -1], [2, -1]),
  ],
  "\u030a": [line([0, 0], [-2, -1], [-2, -3], [0, -4], [2, -3], [2, -1], [0, 0])],
  "\u030b": [line([-1, -4], [-3, 0]), line([4, -4], [2, 0])],
  "\u030c": [line([-3, -4], [0, 0], [3, -4])],
};

const COMMA = [line([0, 0], [1, 1], [0, 3], [-1, 4])];
/** Zeichen unter dem Buchstaben, um x = 0; ihr oberes Ende liegt auf der Grundlinie oder darunter. */
const BELOW: Record<string, Stroke[]> = {
  "\u0323": [line([0, 3], [0, 4], [1, 4], [1, 3], [0, 3])],
  "\u0326": COMMA.map((stroke) => stroke.map(({ x, y }) => ({ x, y: y + 3 }))),
  "\u0327": [line([0, 0], [-1, 2], [1, 2], [2, 4], [1, 6], [-2, 6])],
  "\u0328": [line([3, 0], [1, 2], [1, 5], [3, 6], [5, 5])],
};

const BASELINE = 9;
const CEDILLA = "\u0327";
const COMMA_BELOW = "\u0326";
/** Hier heißt das Zeichen in Unicode Cedille, geschrieben wird im Lettischen ein Komma (Unicode, 7.1). */
const COMMA_LETTERS = "GKLNRklnr";

type Extent = { top: number; middle: number };

/** Der höchste Punkt eines Buchstabens und die Mitte seines oberen Teils: darüber steht der Akzent. */
const topOf = ({ strokes }: Glyph): Extent => {
  const points = strokes.flat();
  const top = Math.min(...points.map(({ y }) => y));
  const xs = points.filter(({ y }) => y <= top + 4).map(({ x }) => x);
  return { top, middle: (Math.min(...xs) + Math.max(...xs)) / 2 };
};

const footOf = ({ strokes }: Glyph): number => {
  const xs = strokes
    .flat()
    .filter(({ y }) => Math.abs(y - BASELINE) <= 2)
    .map(({ x }) => x);
  return xs.length === 0 ? 0 : (Math.min(...xs) + Math.max(...xs)) / 2;
};

/** So viel Luft bleibt zwischen Buchstabe und Akzent und zwischen zwei Akzenten (ễ). */
const GAP = 2;

const withMark = (glyph: Glyph, mark: string, base: string): Glyph | null => {
  // Ein Akzent auf einem Leerzeichen hat keinen Buchstaben, über dem er stünde.
  if (glyph.strokes.length === 0) return null;
  const above = ABOVE[mark];
  if (above) {
    const { top, middle } = topOf(glyph);
    return withStrokes(glyph, ...moved(above, middle, top - GAP));
  }
  // Das kleine ģ hat unten keinen Platz; sein Komma steht darüber.
  if (mark === CEDILLA && base === "g") {
    const { top, middle } = topOf(glyph);
    return withStrokes(glyph, ...moved(COMMA, middle, top - GAP - 4));
  }
  const below = BELOW[mark === CEDILLA && COMMA_LETTERS.includes(base) ? COMMA_BELOW : mark];
  return below ? withStrokes(glyph, ...moved(below, footOf(glyph), BASELINE)) : null;
};

const SPACE = letter(" ");
const NOTHING: Glyph = { left: 0, right: 0, strokes: [] };

/**
 * Das Zeichen, wie man es sieht (ein Graphem), als Striche: aus der Schrift, gezeichnet oder aus
 * Buchstabe und Akzenten; null, wenn es eines davon nicht gibt.
 */
export const glyphFor = (grapheme: string): Glyph | null => {
  // Steuerzeichen wie der Trennstrich U+00AD sieht niemand (Unicode, Kategorie Cf); sie fehlen niemandem.
  const visible = grapheme.replace(/\p{Cf}/gu, "");
  if (visible === "") return NOTHING;
  if (/^\p{White_Space}+$/u.test(visible)) return SPACE;
  const [first = "", ...marks] = visible.normalize("NFD");
  const base = SAME_AS[first] ?? first;
  const bare = (base === "i" || base === "j") && marks.some((mark) => mark in ABOVE) ? dotless(base) : null;
  const start = bare ?? ascii.get(base) ?? drawn.get(base) ?? null;
  return marks.reduce<Glyph | null>((glyph, mark) => glyph && withMark(glyph, mark, base), start);
};
