import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema";
import { createdAt, id, timestamp } from "./columns";
// schema.ts reicht diese Tabellen weiter; `nodes` wird erst in den Funktionen unten gelesen.
import { nodes } from "./schema";

export const REQUEST_STATUSES = ["open", "completed", "declined", "cancelled"] as const;
export const SIGNER_STATUSES = ["pending", "signed", "declined"] as const;

/**
 * Unterschriften angefordert (signing/requests.ts): Der Vorgang friert beim Anlegen eine Version der
 * Datei ein und arbeitet nur auf seiner Kopie; jede Unterschrift hängt ein inkrementelles Update an,
 * `current_sha256` ist der Stand im Blob-Speicher. Am Original kann man weiter arbeiten, ohne den
 * Vorgang zu berühren. Ob er abgelaufen ist, sagt `expires_at`, nicht `status`.
 */
export const signatureRequests = sqliteTable(
  "signature_requests",
  {
    id: id(),
    fileId: text("file_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    baseSha256: text("base_sha256").notNull(),
    currentSha256: text("current_sha256").notNull(),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("open"),
    /** Der Reihe nach: Eine Person unterschreibt erst, wenn alle vor ihr (`position`) unterschrieben haben. */
    ordered: integer("ordered", { mode: "boolean" }).notNull().default(false),
    /** Das fertige PDF, eine neue Datei neben dem Original. */
    resultFileId: text("result_file_id").references((): AnySQLiteColumn => nodes.id, {
      onDelete: "set null",
    }),
    /**
     * So viele Seiten für den Prüfbericht hat die eingefrorene Kopie am Ende (signing/report.ts); 0: Das PDF
     * war schon signiert, oder der Vorgang ist älter als der Bericht. Dann liegt der Bericht daneben.
     */
    reportPages: integer("report_pages").notNull().default(0),
    /** Der Prüfbericht als eigene Datei, wenn er nicht im fertigen PDF steht. */
    reportFileId: text("report_file_id").references((): AnySQLiteColumn => nodes.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at").notNull(),
    endedAt: timestamp("ended_at"),
  },
  (table) => [
    index("signature_requests_file").on(table.fileId),
    check(
      "signature_requests_status",
      sql`${table.status} in ('open', 'completed', 'declined', 'cancelled')`,
    ),
  ],
);

/** Die Personen eines Vorgangs, je mit einem eigenen Link (24 Zufallsbytes, wie `invites`). */
export const signatureSigners = sqliteTable(
  "signature_signers",
  {
    id: id(),
    requestId: text("request_id")
      .notNull()
      .references(() => signatureRequests.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    token: text("token").notNull(),
    status: text("status", { enum: SIGNER_STATUSES }).notNull().default("pending"),
    signedAt: timestamp("signed_at"),
    declinedAt: timestamp("declined_at"),
    declineReason: text("decline_reason"),
    /** Der Dialog sagte beim Ablehnen, dass der Eigentümer den Grund liest (#730); ältere Gründe zeigt niemand. */
    declineReasonForOwner: integer("decline_reason_for_owner", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    uniqueIndex("signature_signers_token").on(table.token),
    index("signature_signers_request").on(table.requestId),
    check("signature_signers_status", sql`${table.status} in ('pending', 'signed', 'declined')`),
  ],
);

/** Die Felder einer Person: Anteile der Seite, wie ein Leser sie zeigt (pdf-sign `FieldBox`). */
export const signatureFields = sqliteTable(
  "signature_fields",
  {
    id: id(),
    signerId: text("signer_id")
      .notNull()
      .references(() => signatureSigners.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    page: integer("page").notNull(),
    x: real("x").notNull(),
    y: real("y").notNull(),
    width: real("width").notNull(),
    height: real("height").notNull(),
  },
  (table) => [index("signature_fields_signer").on(table.signerId)],
);

export const SIGNATURE_EVENTS = ["created", "opened", "signed", "declined", "cancelled"] as const;

/**
 * Das Protokoll eines Vorgangs (signing/events.ts), in der Reihenfolge von `at`. Es geht mit dem Vorgang,
 * und mit ihm die IP-Adressen. Dass ein Vorgang abgelaufen ist, sagt `expires_at`, kein Eintrag.
 */
export const signatureEvents = sqliteTable(
  "signature_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    requestId: text("request_id")
      .notNull()
      .references(() => signatureRequests.id, { onDelete: "cascade" }),
    /** Wer über den eigenen Link etwas tat; null, wenn es die anfordernde Person war. */
    signerId: text("signer_id").references(() => signatureSigners.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: SIGNATURE_EVENTS }).notNull(),
    at: timestamp("at").notNull(),
    /** Nur mit SCHREIBZEUG_SIGNING_LOG_IP, sonst null. */
    ip: text("ip"),
    /** Das PDF, wie es bei dem Ereignis vorlag; null bei Ereignissen von vor dem Protokoll. */
    sha256: text("sha256"),
    /** Der Browser war als die anfordernde Person angemeldet, auch wenn der Link einer anderen gehört. */
    byRequester: integer("by_requester", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("signature_events_request").on(table.requestId),
    // Vom Öffnen zählt je Person das erste Mal, und getrennt davon das erste im Browser der anfordernden.
    uniqueIndex("signature_events_opened")
      .on(table.signerId, table.byRequester)
      .where(sql`${table.kind} = 'opened'`),
    check(
      "signature_events_kind",
      sql`${table.kind} in ('created', 'opened', 'signed', 'declined', 'cancelled')`,
    ),
  ],
);

export type SignatureEventRow = typeof signatureEvents.$inferSelect;
export type SignatureRequestRow = typeof signatureRequests.$inferSelect;
export type SignatureSignerRow = typeof signatureSigners.$inferSelect;
export type SignatureFieldRow = typeof signatureFields.$inferSelect;

export const MAIL_STATUSES = ["planned", "sending", "sent", "failed"] as const;

/**
 * Die E-Mails mit den Links zum Unterschreiben (signing/mails.ts), eine Zeile je Versand. Hat eine Person eine,
 * zeigt der Server ihren Link niemandem sonst. Geht der Vorgang, bleibt die Zeile ohne ihn stehen, nur mit
 * Konto und Zeit: Sie zählt für die Grenze je Tag. Ist sie älter, geht sie mit der nächsten E-Mail dieses Servers.
 */
export const signatureMails = sqliteTable(
  "signature_mails",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Das Konto, das sie verschickte; null, wenn es das Konto nicht mehr gibt (accounts/delete.ts). */
    sentBy: text("sent_by").references(() => user.id, { onDelete: "set null" }),
    /** Wer sie bekommt; null, wenn der Vorgang mit seiner Datei gelöscht ist. */
    signerId: text("signer_id").references(() => signatureSigners.id, { onDelete: "set null" }),
    /** Die Sprache der anfordernden Person: Der Reihe nach geht die E-Mail erst hinaus, wenn eine andere Person unterschreibt. */
    language: text("language", { enum: ["de", "en"] }).notNull(),
    /** Vorgemerkt, und sobald der Mailserver sie annahm, wann das war. */
    at: timestamp("at").notNull(),
    /** `planned`: noch nicht an der Reihe. `sent`: Der Mailserver hat sie angenommen; ob sie ankam, weiß der Server nicht. */
    status: text("status", { enum: MAIL_STATUSES }).notNull(),
  },
  (table) => [
    index("signature_mails_signer").on(table.signerId),
    index("signature_mails_sender").on(table.sentBy, table.at),
    check("signature_mails_status", sql`${table.status} in ('planned', 'sending', 'sent', 'failed')`),
  ],
);

export type SignatureMailRow = typeof signatureMails.$inferSelect;
