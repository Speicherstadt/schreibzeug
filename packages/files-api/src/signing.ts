import { z } from "zod";
import { createInviteSchema } from "./schemas";

/**
 * Unterschriften anfordern (docs/internals/pdf-signatures.md, „Signatures from others“): ein Vorgang über ein PDF, je
 * Person ein Link und Felder auf den Seiten, die nur sie ausfüllt.
 */

/** Höchstens so viele Personen je Vorgang und Felder je Person: genug für Verträge, wenig zu prüfen. */
export const MAX_SIGNERS = 10;
export const MAX_FIELDS = 20;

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
  /** Freiwillig: Wer vor Ort unterschreibt, braucht keine (issue #106). Leer heißt: keine angegeben. */
  email: z
    .union(
      [
        z.literal(""),
        z
          .email()
          .max(254)
          .transform((email) => email.toLowerCase()),
      ],
      "Das ist keine gültige E-Mail-Adresse.",
    )
    .default(""),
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
  /** Wie lange der Vorgang gilt, in Tagen: dieselben Fristen wie Einladungslinks. */
  days: createInviteSchema.shape.days,
  /** Die Version, die der Dialog zeigte; ist eine neuere gespeichert, antwortet der Server 409. */
  version: z.number().int().positive(),
  /** Der Reihe nach unterschreiben, in der Reihenfolge von `signers`. */
  ordered: z.boolean().default(false),
  /**
   * Der Server verschickt die Links per E-Mail an alle mit Adresse und gibt sie dann nicht mehr heraus. Nur wo er
   * einen Mailserver hat (`signatureMail` in GET /info).
   */
  mail: z.boolean().default(false),
});

/** Wie weit ein Vorgang ist; `expired`: noch offen, aber über die Frist. */
export const signatureRequestStatusSchema = z.enum(["open", "completed", "declined", "cancelled", "expired"]);
export const signerStatusSchema = z.enum(["pending", "signed", "declined"]);

/** Wie es um die E-Mail mit dem Link steht; `planned`: Sie geht hinaus, wenn die Person an der Reihe ist. `sent`: Der Mailserver hat sie angenommen, mehr weiß der Server nicht. */
export const signerMailSchema = z.enum(["planned", "sending", "sent", "failed"]);

/** Eine Person im Vorgang, wie die anfordernde Person sie sieht: mit ihrem Link, wenn sie ihn selbst weitergibt. */
export const signerSchema = z.object({
  name: z.string(),
  /** Leer, wenn keine angegeben ist. */
  email: z.string(),
  /** Der Link; null, wenn der Server ihn per E-Mail verschickt: Dann kennt ihn nur, wer sie bekommt. */
  token: z.string().nullable(),
  /** null: keine E-Mail, die anfordernde Person gibt den Link weiter. */
  mail: signerMailSchema.nullable(),
  status: signerStatusSchema,
  signedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Warum die Person ablehnte, wie sie es schrieb; null, wenn sie keinen Grund nannte oder nicht ablehnte. */
  declineReason: z.string().nullable(),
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
  /** Der Prüfbericht als eigene Datei; null, solange es ihn nicht gibt oder wenn er im fertigen PDF steht. */
  reportFileId: z.string().nullable(),
  /** Der Reihe nach, in der Reihenfolge von `signers`. */
  ordered: z.boolean(),
  signers: z.array(signerSchema),
});

/**
 * Ein Ereignis im Protokoll des Vorgangs, nur für den Eigentümer der Datei. `signerName`: die Person, deren
 * Link es war; `byRequester`: Der Browser war als die anfordernde Person angemeldet. `ip` und `sha256` (das
 * PDF, wie es bei dem Ereignis vorlag) sind null, wo sie niemand kennt, `ip` auch, wo der Server sie nicht speichert.
 */
export const signatureEventSchema = z.object({
  kind: z.enum(["created", "mailed", "opened", "signed", "declined", "cancelled", "expired"]),
  at: z.iso.datetime({ offset: true }),
  signerName: z.string().nullable(),
  ip: z.string().nullable(),
  sha256: z.string().nullable(),
  byRequester: z.boolean(),
});

/** Was die Person über ihren Link erfährt: nur ihr Teil, keine anderen Personen. */
export const signingSchema = z.object({
  fileName: z.string(),
  requesterName: z.string(),
  signerName: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  fields: z.array(signatureFieldSchema),
  /** Wie viele vor der Person noch unterschreiben müssen (der Reihe nach); 0: Sie ist dran. Ohne Namen. */
  waitingFor: z.number().int().min(0),
  /** Ob die anfordernde Person eine E-Mail-Adresse zu ihr eingetragen hat; welche, steht hier nicht. */
  hasEmail: z.boolean(),
  /** Ob der Server ihr den Link per E-Mail geschickt hat; auch das sagt ihr die Seite. */
  mailed: z.boolean(),
  /**
   * Ob der Server die IP-Adresse der Person im Protokoll speichert oder von vor dem Ausschalten noch hat.
   * Beides sagt ihr die Seite.
   */
  logsIp: z.boolean(),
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

/** Welche Person, als Stelle in `signers`, ihre E-Mail noch einmal bekommt. */
export const resendMailSchema = z.object({ signer: z.number().int().min(0) });

export const declineSchema = z.object({ reason: z.string().trim().max(500).optional() });

export type SignatureField = z.infer<typeof signatureFieldSchema>;
export type CreateSignatureRequest = z.infer<typeof createSignatureRequestSchema>;
export type SignatureRequest = z.infer<typeof signatureRequestSchema>;
export type SignatureRequestStatus = z.infer<typeof signatureRequestStatusSchema>;
export type SignatureEvent = z.infer<typeof signatureEventSchema>;
export type Signer = z.infer<typeof signerSchema>;
export type SignerMail = z.infer<typeof signerMailSchema>;
export type SignerStatus = z.infer<typeof signerStatusSchema>;
export type Signing = z.infer<typeof signingSchema>;
export type Sign = z.infer<typeof signSchema>;
export type Decline = z.infer<typeof declineSchema>;
