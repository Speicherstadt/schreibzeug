import { z } from "zod";

/**
 * Unterschriften anfordern (docs/pdf.md, „Signatures from others“): ein Vorgang über ein PDF, je
 * Person ein Link und Felder auf den Seiten, die nur sie ausfüllt.
 */

/** Höchstens so viele Personen je Vorgang und Felder je Person: genug für Verträge, wenig zu prüfen. */
export const MAX_SIGNERS = 10;
export const MAX_FIELDS = 20;

/** Wie lange ein Vorgang gilt, in Tagen: dieselben Fristen wie Einladungslinks. */
export const SIGNING_DAYS = [1, 7, 30] as const;

const share = z.number().finite().min(0).max(1);

/**
 * Ein Feld als Anteil der Seite, wie ein Leser sie zeigt (gedreht, CropBox), von oben links;
 * `page` zählt ab 0. Ob es auf seiner Seite liegt, prüft der Server am PDF (pdf-sign `addInkSignature`).
 */
export const signatureFieldSchema = z.object({
  page: z.number().int().min(0).max(9999),
  x: share,
  y: share,
  width: share.positive("Ein Feld braucht eine Breite."),
  height: share.positive("Ein Feld braucht eine Höhe."),
});

export const signerInputSchema = z.object({
  name: z.string().trim().min(1, "Wie heißt die Person?").max(100),
  email: z
    .email("Das ist keine gültige E-Mail-Adresse.")
    .max(254)
    .transform((email) => email.toLowerCase()),
  fields: z
    .array(signatureFieldSchema)
    .min(1, "Jede Person braucht mindestens ein Feld.")
    .max(MAX_FIELDS, `Höchstens ${MAX_FIELDS} Felder je Person.`),
});

export const createSignatureRequestSchema = z.object({
  signers: z
    .array(signerInputSchema)
    .min(1, "Wer soll unterschreiben?")
    .max(MAX_SIGNERS, `Höchstens ${MAX_SIGNERS} Personen je Vorgang.`),
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7),
  /** Die Version, die der Dialog zeigte; ist eine neuere gespeichert, antwortet der Server 409. */
  version: z.number().int().positive(),
});

/** Wie weit ein Vorgang ist; `expired`: noch offen, aber über die Frist. */
export const signatureRequestStatusSchema = z.enum(["open", "completed", "declined", "cancelled", "expired"]);
export const signerStatusSchema = z.enum(["pending", "signed", "declined"]);

/** Eine Person im Vorgang, wie die anfordernde Person sie sieht: mit ihrem Link. */
export const signerSchema = z.object({
  name: z.string(),
  email: z.string(),
  token: z.string(),
  status: signerStatusSchema,
  signedAt: z.iso.datetime({ offset: true }).nullable(),
  fields: z.array(signatureFieldSchema),
});

export const signatureRequestSchema = z.object({
  id: z.string(),
  fileId: z.string(),
  /** Die Version der Datei, die beim Anlegen eingefroren wurde. */
  version: z.number().int(),
  status: signatureRequestStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  /** Das fertige PDF als neue Datei, sobald alle unterschrieben haben. */
  resultFileId: z.string().nullable(),
  signers: z.array(signerSchema),
});

/** Was die Person über ihren Link erfährt: nur ihr Teil, keine anderen Personen. */
export const signingSchema = z.object({
  fileName: z.string(),
  requesterName: z.string(),
  signerName: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  fields: z.array(signatureFieldSchema),
});

/** Höchstens so viele Striche und Punkte: eine Unterschrift hat einige Dutzend Striche. */
export const MAX_STROKES = 200;
export const MAX_POINTS = 20_000;

const coordinate = z.number().finite().min(-100_000).max(100_000);

export const signSchema = z.object({
  strokes: z
    .array(z.array(z.object({ x: coordinate, y: coordinate })).max(MAX_POINTS))
    .min(1, "Die Unterschrift ist leer.")
    .max(MAX_STROKES, "Die Unterschrift hat zu viele Striche.")
    .refine((strokes) => strokes.flat().length > 0, "Die Unterschrift ist leer.")
    .refine((strokes) => strokes.flat().length <= MAX_POINTS, "Die Unterschrift hat zu viele Punkte."),
});

export const declineSchema = z.object({ reason: z.string().trim().max(500).optional() });

export type SignatureField = z.infer<typeof signatureFieldSchema>;
export type CreateSignatureRequest = z.infer<typeof createSignatureRequestSchema>;
export type SignatureRequest = z.infer<typeof signatureRequestSchema>;
export type SignatureRequestStatus = z.infer<typeof signatureRequestStatusSchema>;
export type Signer = z.infer<typeof signerSchema>;
export type SignerStatus = z.infer<typeof signerStatusSchema>;
export type Signing = z.infer<typeof signingSchema>;
export type Sign = z.infer<typeof signSchema>;
export type Decline = z.infer<typeof declineSchema>;
