import type { SignatureField } from "@schreibzeug/files-api";

/**
 * Felder auf einer Seite, wie der Dialog sie setzt: Anteile der angezeigten Seite von oben links
 * (pdf-sign `FieldBox`). Ein neues Feld ist so breit wie eine Unterschrift von etwa 6 cm auf A4.
 */
export const FIELD_WIDTH = 0.3;
export const FIELD_HEIGHT = 0.07;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Hundertstel Promille reichen; so bleiben die Zahlen kurz, die der Server bekommt. */
const round = (value: number) => Math.round(value * 100_000) / 100_000;

/**
 * Ein Feld, dessen Mitte an der Stelle liegt, aber ganz auf der Seite. Höhe und Breite in Anteilen
 * der Seite; auf einer quer liegenden Seite wird es entsprechend flacher, damit es gleich aussieht.
 */
export const fieldAt = (page: number, point: { x: number; y: number }, aspect: number): SignatureField => {
  const width = FIELD_WIDTH;
  const height = Math.min(FIELD_HEIGHT * aspect, 0.5);
  return {
    page,
    x: round(clamp(point.x - width / 2, 0, 1 - width)),
    y: round(clamp(point.y - height / 2, 0, 1 - height)),
    width,
    height: round(height),
  };
};

/** Das Feld verschoben, aber ganz auf der Seite. */
export const moveField = (field: SignatureField, dx: number, dy: number): SignatureField => ({
  ...field,
  x: round(clamp(field.x + dx, 0, 1 - field.width)),
  y: round(clamp(field.y + dy, 0, 1 - field.height)),
});
