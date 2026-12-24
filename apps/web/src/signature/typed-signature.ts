import type { Stroke } from "@schreibzeug/editor-core";
import { MAX_STROKES } from "@schreibzeug/files-api";
import { glyphFor } from "./glyphs";

/**
 * Ein getippter Name als Unterschrift: Striche wie gezeichnet, die denselben Weg ins PDF gehen (#81,
 * Punkt 3). So braucht das PDF keine Schrift.
 */

/** Ein Zeichen, wie man es sieht, auch aus mehreren Codepunkten. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export type TypedSignature = {
  strokes: Stroke[];
  /** Die Zeichen, für die es keine Striche gibt, je einmal: Damit ist die Unterschrift nicht vollständig. */
  missing: string[];
  /** Mehr Striche, als der Server für eine Unterschrift annimmt (files-api `MAX_STROKES`). */
  tooLong: boolean;
};

/** Weit über jedem Namen: Was länger ist, wird gar nicht erst zu Strichen. */
const MAX_CHARACTERS = 1000;

export const typedSignature = (text: string): TypedSignature => {
  if (text.length > MAX_CHARACTERS) return { strokes: [], missing: [], tooLong: true };
  const characters = Array.from(graphemes.segment(text.normalize("NFC")), ({ segment }) => segment);
  const glyphs = characters.map((character) => ({ character, glyph: glyphFor(character) }));
  const missing = glyphs.flatMap(({ character, glyph }) => (glyph ? [] : [character]));
  const { strokes } = glyphs.reduce<{ strokes: Stroke[]; at: number }>(
    ({ strokes, at }, { glyph }) =>
      glyph
        ? {
            strokes: [
              ...strokes,
              ...glyph.strokes.map((stroke) => stroke.map(({ x, y }) => ({ x: at + x - glyph.left, y }))),
            ],
            at: at + glyph.right - glyph.left,
          }
        : { strokes, at },
    { strokes: [], at: 0 },
  );
  return { strokes, missing: [...new Set(missing)], tooLong: strokes.length > MAX_STROKES };
};

/** Der Rand um die Schrift im Feld und wie groß ein kurzer Name höchstens wird, in Pixeln des Felds. */
const MARGIN = 20;
const MAX_SCALE = 3.5;

/** Die Striche in der Mitte des Felds, so groß, wie sie hineinpassen, mit ihren Proportionen. */
export const fitToPad = (strokes: Stroke[], pad: { width: number; height: number }): Stroke[] => {
  const points = strokes.flat();
  if (points.length === 0) return [];
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    MAX_SCALE,
    (pad.width - 2 * MARGIN) / Math.max(right - left, 1),
    (pad.height - 2 * MARGIN) / Math.max(bottom - top, 1),
  );
  return strokes.map((stroke) =>
    stroke.map(({ x, y }) => ({
      x: pad.width / 2 + (x - (left + right) / 2) * scale,
      y: pad.height / 2 + (y - (top + bottom) / 2) * scale,
    })),
  );
};
