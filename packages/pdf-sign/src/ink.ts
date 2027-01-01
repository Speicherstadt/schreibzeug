import { PDFDocument, PDFHexString, type PDFPage, type PDFRef, PDFString } from "pdf-lib";
import { addToAnnots, docMdpPermission } from "./placeholder";
import { asResult, refuse, type Signed } from "./refusal";
import { appendUpdate, openForUpdate } from "./update";

/**
 * Eine gezeichnete Unterschrift in Feldern: je Feld eine Ink-Anmerkung (ISO 32000-1 12.5.6.13) mit
 * Erscheinungsbild (12.5.5), als inkrementelles Update angehängt (update.ts). So zeigt jeder Leser
 * dieselben Striche, und frühere Signaturen behalten ihre Bytes. Es ist keine digitale Signatur.
 */

/**
 * Ein Feld als Anteil der Seite, wie ein Leser sie zeigt: gedreht nach /Rotate, beschnitten auf die
 * CropBox, gemessen von oben links; `page` zählt ab 0.
 */
export type FieldBox = { page: number; x: number; y: number; width: number; height: number };

/** Ein Punkt der Zeichnung, in ihren eigenen Einheiten (Pixel des Dialogs), von oben links. */
export type InkPoint = { x: number; y: number };

export type InkSignature = {
  strokes: InkPoint[][];
  /** Wer unterschreibt: /T der Anmerkung, der Name, den Leser an ihr zeigen. */
  author: string;
  date: Date;
};

/** Die Farbe der Striche, wie im Dialog (`signature-dialog.tsx`, #1e3a8a), und die Stärke in pt. */
const INK_COLOR = [0x1e, 0x3a, 0x8a].map((channel) => Math.round((channel / 255) * 1000) / 1000);
const INK_WIDTH = 1.2;

/** Drucken und Gesperrt (12.5.3, Tabelle 165, Bits 3 und 8): gedruckt, und kein Leser verschiebt sie. */
const PRINT_AND_LOCKED = 4 + 128;

type Point = [number, number];
type Box = { x: number; y: number; width: number; height: number };

/** Hundertstel Punkt reichen; so schreibt das PDF keine Zahlen wie 126.29999999999995. */
const round = (value: number) => Math.round(value * 100) / 100;

type Edges = { left: number; bottom: number; right: number; top: number };

/** Ein Rechteck, gleich aus welchen zwei gegenüberliegenden Ecken (7.9.5). */
const edgesOf = ({
  x,
  y,
  width,
  height,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
}): Edges => ({
  left: Math.min(x, x + width),
  bottom: Math.min(y, y + height),
  right: Math.max(x, x + width),
  top: Math.max(y, y + height),
});

/** Eine Box der Seite; pdf-lib wirft, wenn sie kein Rechteck aus vier Zahlen ist. */
const boxOf = (read: () => { x: number; y: number; width: number; height: number }): Edges | null => {
  try {
    return edgesOf(read());
  } catch {
    return null;
  }
};

/**
 * Was ein Leser von der Seite zeigt: die CropBox, geschnitten mit der MediaBox (14.11.2); liegt sie
 * ganz außerhalb, die MediaBox, wie Poppler (`Page.cc` `clipBoxes`) und pdf.js (`getBoundingBox`).
 */
const visibleEdges = (page: PDFPage): Edges => {
  const media = boxOf(() => page.getMediaBox());
  if (!media) refuse("Die Seite hat keine lesbare Größe (MediaBox).", "no_media_box");
  // Eine Seite ohne Fläche zeigt kein Leser; Felder darauf hätten keine Maße.
  if (!(media.right > media.left && media.top > media.bottom))
    refuse("Die Seite hat keine Fläche (MediaBox).", "empty_media_box");
  // Eine Box aus mehr oder weniger als vier Zahlen lassen Poppler (`Page.cc` `readBox`) und pdf.js
  // (`isNumberArray(box, 4)`) nicht gelten; dann zeigen sie die MediaBox.
  const crop = boxOf(() => page.getCropBox()) ?? media;
  const cut = {
    left: Math.max(media.left, crop.left),
    bottom: Math.max(media.bottom, crop.bottom),
    right: Math.min(media.right, crop.right),
    top: Math.min(media.top, crop.top),
  };
  return cut.right > cut.left && cut.top > cut.bottom ? cut : media;
};

/** /Rotate in Grad; pdf-lib wirft, wenn es keine Zahl ist (ein Name, ein Text, ein Array). */
const rotationOf = (page: PDFPage): number => {
  try {
    return page.getRotation().angle;
  } catch {
    return refuse("Die Drehung der Seite (/Rotate) ist keine Zahl.", "rotate_not_a_number");
  }
};

/**
 * Von der angezeigten Seite (Punkte von oben links) in den Benutzerraum der Seite (Punkte von unten
 * links): /Rotate dreht die Anzeige im Uhrzeigersinn (Tabelle 30), der sichtbare Teil ist ihr Ausschnitt.
 */
const toUserSpace = (page: PDFPage) => {
  const { left, bottom, right, top } = visibleEdges(page);
  const rotation = (((rotationOf(page) % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const turned = rotation === 90 || rotation === 270;
  const [width, height] = [right - left, top - bottom];
  const shown = turned ? { width: height, height: width } : { width, height };
  const map = {
    0: ([x, y]: Point): Point => [left + x, top - y],
    90: ([x, y]: Point): Point => [left + y, bottom + x],
    180: ([x, y]: Point): Point => [right - x, bottom + y],
    270: ([x, y]: Point): Point => [right - y, top - x],
  }[rotation];
  if (!map) refuse("Die Seite ist um einen Winkel gedreht, den ein PDF nicht kennt.", "rotate_unknown");
  return { shown, map, rotation };
};

/** Eine Seite, wie ein Leser sie zeigt: Breite und Höhe in Punkten, und um wie viel sie gedreht ist. */
export type ShownPage = { width: number; height: number; rotation: 0 | 90 | 180 | 270 };

/**
 * Die Seiten, wie ein Leser sie zeigt, nach denselben Regeln wie die Felder (sichtbarer Teil,
 * /Rotate): So setzt die Oberfläche Felder auf ein Bild der Seite, das zu dem passt, was hier daraus wird.
 */
export const shownPages = (pdf: Uint8Array): Promise<Signed<ShownPage[]>> =>
  asResult(async () => {
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPages().map((page) => {
      const { shown, rotation } = toUserSpace(page);
      return { width: round(shown.width), height: round(shown.height), rotation };
    });
  });

/** Das Feld in Punkten der angezeigten Seite; ein Feld, das über die Seite hinausreicht, gilt nicht. */
const shownBox = (field: FieldBox, shown: { width: number; height: number }): Box => {
  const { x, y, width, height } = field;
  const inside = [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0;
  if (!inside || x + width > 1 || y + height > 1)
    refuse("Ein Feld liegt nicht ganz auf seiner Seite.", "field_off_page");
  return {
    x: x * shown.width,
    y: y * shown.height,
    width: width * shown.width,
    height: height * shown.height,
  };
};

/** Kleinster und größter Wert, ohne sie alle auf einmal als Argumente zu übergeben (Stack). */
const extent = (values: number[]) =>
  values.reduce((range, value) => ({ min: Math.min(range.min, value), max: Math.max(range.max, value) }), {
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
  });

/**
 * Die Striche ins Feld, mit ihren Proportionen so groß wie es passt und in seiner Mitte; ein Strich
 * ohne Breite oder Höhe zählt als ein Punkt breit, wie in `editor-core/src/pdf-signature.ts`. Der
 * halbe Stift bleibt an jedem Rand frei: Das Erscheinungsbild wird auf das Feld beschnitten
 * (Tabelle 95, /BBox), ein Strich am Rand wäre sonst nur halb so dick.
 */
const fitInto = (strokes: InkPoint[][], field: Box): Point[][] => {
  const inset = Math.min(INK_WIDTH / 2, field.width / 4, field.height / 4);
  const box = {
    x: field.x + inset,
    y: field.y + inset,
    width: field.width - 2 * inset,
    height: field.height - 2 * inset,
  };
  const points = strokes.flat();
  const xs = extent(points.map((point) => point.x));
  const ys = extent(points.map((point) => point.y));
  const drawn = { width: xs.max - xs.min, height: ys.max - ys.min };
  const scale = Math.min(box.width / Math.max(drawn.width, 1), box.height / Math.max(drawn.height, 1));
  const left = box.x + (box.width - drawn.width * scale) / 2;
  const top = box.y + (box.height - drawn.height * scale) / 2;
  return strokes
    .filter((stroke) => stroke.length > 0)
    .map((stroke) =>
      stroke.map(({ x, y }): Point => [left + (x - xs.min) * scale, top + (y - ys.min) * scale]),
    );
};

/** Die Striche als Pfade (8.5.2): je Strich moveto, lineto; ein einzelner Punkt wird ein runder Punkt. */
const pathOperators = (paths: Point[][]): string =>
  paths
    .map((path) => {
      const [first = [0, 0], ...rest] = path;
      const lines = (rest.length > 0 ? rest : [first]).map(([x, y]) => `${round(x)} ${round(y)} l`);
      return [`${round(first[0])} ${round(first[1])} m`, ...lines, "S"].join("\n");
    })
    .join("\n");

/**
 * Höchstens so viele Felder und Punkte: genug für jeden Vorgang (10 Personen mit je 20 Feldern) und
 * jede Unterschrift, wenig Arbeit für Striche von außen.
 */
export const MAX_INK_FIELDS = 200;
export const MAX_INK_POINTS = 20_000;

/** Weiter weg liegt kein gezeichneter Punkt; größere Zahlen machen das Einpassen zu NaN (1e308 − −1e308). */
const MAX_COORDINATE = 1_000_000;

const checkStrokes = (strokes: InkPoint[][]) => {
  const points = strokes.flat();
  if (points.length === 0) refuse("Die Unterschrift ist leer.", "ink_empty");
  if (points.length > MAX_INK_POINTS) refuse("Die Unterschrift hat zu viele Punkte.", "ink_too_many_points");
  const plausible = (value: number) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
  if (!points.every((point) => plausible(point.x) && plausible(point.y))) {
    refuse("Die Unterschrift enthält ungültige Punkte.", "ink_invalid_points");
  }
};

/** Eine Ink-Anmerkung mit Erscheinungsbild auf der Seite; gibt die Referenzen der neuen Objekte. */
const addInk = (page: PDFPage, field: FieldBox, ink: InkSignature): PDFRef[] => {
  const { context } = page.doc;
  const { shown, map } = toUserSpace(page);
  const box = shownBox(field, shown);
  const [x1, y1] = map([box.x, box.y]);
  const [x2, y2] = map([box.x + box.width, box.y + box.height]);
  const rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].map(round);
  const paths = fitInto(ink.strokes, box).map((path) => path.map(map));

  const appearance = context.stream(
    `q\n${INK_COLOR.join(" ")} RG\n${INK_WIDTH} w\n1 J\n1 j\n${pathOperators(paths)}\nQ\n`,
    { Type: "XObject", Subtype: "Form", BBox: rect },
  );
  const appearanceRef = context.register(appearance);
  const annotation = context.obj({
    Type: "Annot",
    Subtype: "Ink",
    Rect: rect,
    InkList: paths.map((path) => path.flatMap(([x, y]) => [round(x), round(y)])),
    F: PRINT_AND_LOCKED,
    C: INK_COLOR,
    BS: { W: INK_WIDTH, S: "S" },
    T: PDFHexString.fromText(ink.author),
    M: PDFString.fromDate(ink.date),
    P: page.ref,
    AP: { N: appearanceRef },
  });
  const annotationRef = context.register(annotation);
  addToAnnots(page, annotationRef);
  return [appearanceRef, annotationRef];
};

/**
 * Das PDF mit derselben gezeichneten Unterschrift in jedem Feld, als inkrementelles Update. Ein
 * zertifiziertes PDF erlaubt neue Anmerkungen erst mit DocMDP P 3 (12.8.2.2, Tabelle 254).
 */
export const addInkSignature = (
  pdf: Uint8Array,
  fields: FieldBox[],
  ink: InkSignature,
): Promise<Signed<Uint8Array>> => asResult(() => addInks(pdf, fields, ink));

const addInks = async (pdf: Uint8Array, fields: FieldBox[], ink: InkSignature): Promise<Uint8Array> => {
  if (fields.length === 0) refuse("Es gibt kein Feld für die Unterschrift.", "no_fields");
  if (fields.length > MAX_INK_FIELDS) refuse("Es sind zu viele Felder.", "too_many_fields");
  checkStrokes(ink.strokes);
  const opened = await openForUpdate(pdf);
  const permission = docMdpPermission(opened.doc.catalog);
  if (permission !== null && permission < 3) {
    refuse(
      "Das PDF ist so zertifiziert, dass keine Anmerkung dazukommen darf; eine Unterschrift würde die Zertifizierung ungültig machen.",
      "certified_no_annotation",
    );
  }
  const pages = opened.doc.getPages();
  const changed = fields.flatMap((field) => {
    const page = Number.isInteger(field.page) ? pages[field.page] : undefined;
    if (!page) refuse("Ein Feld liegt auf einer Seite, die das PDF nicht hat.", "page_missing");
    return [...addInk(page, field, ink), page.ref];
  });
  return appendUpdate(pdf, opened, changed);
};
