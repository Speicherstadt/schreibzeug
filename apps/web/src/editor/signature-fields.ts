import type { SignatureField, SignatureRequestStatus, SignerStatus } from "@schreibzeug/files-api";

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

/** Eine Person, wie das Formular sie hält, bevor der Vorgang angelegt ist. */
export type SignerDraft = { name: string; email: string; fields: SignatureField[] };

export const emptySigner = (): SignerDraft => ({ name: "", email: "", fields: [] });

/** Was an einer Person noch fehlt oder nicht stimmt, das Erste zuerst; null, wenn sie vollständig ist. */
export type SignerProblem = "name" | "email" | "fields";

/** Eine Adresse, wie Formulare sie prüfen; die genaue Prüfung macht der Server (files-api). */
const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export const problemOf = (signer: SignerDraft): SignerProblem | null => {
  if (!signer.name.trim()) return "name";
  // Freiwillig: Beim Anlegen steht noch nicht fest, wer vor Ort und wer über den Link unterschreibt.
  if (signer.email && !looksLikeEmail(signer.email)) return "email";
  return signer.fields.length === 0 ? "fields" : null;
};

/** Ein Feld mit Person und Stelle, für die Seite, die gezeigt wird. */
export type PlacedField = { signer: number; index: number; field: SignatureField; name: string };

export const placedOn = (
  signers: SignerDraft[],
  page: number,
  nameOf: (signer: SignerDraft, index: number) => string,
): PlacedField[] =>
  signers.flatMap((signer, at) =>
    signer.fields.flatMap((field, index) =>
      field.page === page ? [{ signer: at, index, field, name: nameOf(signer, at) }] : [],
    ),
  );

/** Die Personen mit dem Feld geändert oder, bei null, entfernt. */
export const changeField = (
  signers: SignerDraft[],
  placed: Pick<PlacedField, "signer" | "index">,
  change: (field: SignatureField) => SignatureField | null,
): SignerDraft[] =>
  signers.map((signer, at) =>
    at !== placed.signer
      ? signer
      : {
          ...signer,
          fields: signer.fields.flatMap((field, index) => {
            if (index !== placed.index) return [field];
            const changed = change(field);
            return changed ? [changed] : [];
          }),
        },
  );

/** Die Person an `at` eine Stelle nach oben (-1) oder unten (1); am Rand bleibt alles, wie es ist. */
export const moveSigner = (signers: SignerDraft[], at: number, by: -1 | 1): SignerDraft[] => {
  const to = at + by;
  const moving = signers[at];
  const other = signers[to];
  if (moving === undefined || other === undefined) return signers;
  const moved = [...signers];
  moved[to] = moving;
  moved[at] = other;
  return moved;
};

/**
 * Wer in einem offenen Vorgang der Reihe nach dran ist: die erste Person, die noch nicht unterschrieben
 * hat. Ohne Reihenfolge oder wenn der Vorgang nicht mehr offen ist: niemand.
 */
export const turnOf = (request: {
  status: SignatureRequestStatus;
  ordered: boolean;
  signers: Array<{ status: SignerStatus }>;
}): number | null => {
  if (!request.ordered || request.status !== "open") return null;
  const at = request.signers.findIndex((signer) => signer.status === "pending");
  return at < 0 ? null : at;
};

/**
 * Wohin „Feld hinzufügen“ das nächste Feld setzt, nach `placed` Feldern auf der Seite (aller Personen):
 * unten rechts, jedes weitere eine Stufe darüber, damit zwei Felder nicht deckungsgleich liegen; nach
 * sechs wieder unten.
 */
export const addedFieldPoint = (placed: number) => ({ x: 0.75, y: 0.85 - 0.1 * (placed % 6) });
