import { ACCOUNT_ROLES, NODE_KINDS, SHARE_ROLES } from "@schreibzeug/files-api";
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema";

export { account, session, user, verification } from "./auth-schema";

/** Times as milliseconds since 1970, set by the server (SQLite has no time type). */
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });
const createdAt = () =>
  timestamp("created_at")
    .notNull()
    .$defaultFn(() => new Date());
const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

/**
 * How a name is compared: case-insensitively, also for umlauts (SQLite's own lower() only knows
 * ASCII). Names are unique per folder by this key, and lists are sorted by it.
 */
export const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

/**
 * Folders and files in one tree. A node in the trash keeps its place; `trashed_at` is set on it and,
 * with the same time, on everything below it, so "not in the trash" is one column everywhere.
 * `trash_root` marks the node the user trashed: the trash lists those, and restoring one restores
 * exactly what was trashed with it.
 */
export const nodes = sqliteTable(
  "nodes",
  {
    id: id(),
    parentId: text("parent_id").references((): AnySQLiteColumn => nodes.id, { onDelete: "cascade" }),
    /**
     * Whose files these are; everything below a folder belongs to its owner. Empty only for files
     * from before there were accounts, which the first account takes over (auth.ts).
     */
    ownerId: text("owner_id").references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: NODE_KINDS }).notNull(),
    name: text("name").notNull(),
    /** `nameKey(name)`, kept by the repository. */
    nameKey: text("name_key").notNull(),
    mime: text("mime"),
    size: integer("size"),
    version: integer("version"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at")
      .notNull()
      .$defaultFn(() => new Date()),
    trashedAt: timestamp("trashed_at"),
    trashRoot: integer("trash_root", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    // Names are unique per folder among nodes outside the trash; at the top level per owner.
    // drizzle-kit 0.31 quotes the expressions of a SQLite index as column names; the line in
    // drizzle/0000_init.sql is corrected by hand. Check it when this index changes.
    uniqueIndex("nodes_name_per_parent")
      .on(sql`coalesce(${table.ownerId}, '')`, sql`coalesce(${table.parentId}, '')`, table.nameKey)
      .where(sql`${table.trashedAt} is null`),
    index("nodes_parent").on(table.parentId),
    index("nodes_owner").on(table.ownerId),
    index("nodes_recent")
      .on(table.updatedAt)
      .where(sql`${table.kind} = 'file' and ${table.trashedAt} is null`),
    check("nodes_kind", sql`${table.kind} in ('folder', 'file')`),
    check(
      "nodes_file_fields",
      sql`(${table.kind} = 'folder') = (${table.mime} is null and ${table.size} is null and ${table.version} is null)`,
    ),
  ],
);

/**
 * The saved states of a file, thinned out with age (files/thinning.ts). The bytes live in the blob
 * store under their SHA-256.
 */
export const versions = sqliteTable(
  "versions",
  {
    id: id(),
    fileId: text("file_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    /** Chosen to keep: thinning out older versions (files/thinning.ts) never drops it. */
    kept: integer("kept", { mode: "boolean" }).notNull().default(false),
    /**
     * Wer gespeichert hat; null bei Versionen vor Migration 0008 und wenn das Konto gelöscht ist
     * (dann steht `author_deleted`, damit die Oberfläche beides unterscheidet; accounts/delete.ts).
     * Beim gemeinsamen Bearbeiten das Konto, dessen Editor gespeichert hat.
     */
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    authorDeleted: integer("author_deleted", { mode: "boolean" }).notNull().default(false),
    /** Mit einem persönlichen Zugangsschlüssel gespeichert (MCP-Client, Skript), nicht in der App. */
    viaToken: integer("via_token", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("versions_number_per_file").on(table.fileId, table.number)],
);

/**
 * The images put into a file while it was edited (src/files/media.ts). Their bytes are in the blob
 * store like the versions'; a row says an image belongs to this file, so the file's image route
 * serves only those, never another blob whose hash someone has learnt.
 */
export const media = sqliteTable(
  "media",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.fileId, table.sha256] })],
);

/**
 * Who else may open a node, and how: a share on a folder holds for everything below it. The node
 * stays its owner's; files created in a shared folder belong to the folder's owner too.
 */
export const shares = sqliteTable(
  "shares",
  {
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: SHARE_ROLES }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.nodeId, table.userId] }),
    index("shares_user").on(table.userId),
    check("shares_role", sql`${table.role} in ('edit', 'view')`),
  ],
);

/**
 * Shares with an address that has no account yet (Kontext shares a document with colleagues who
 * never opened Dokumente). They become shares when an account with that address appears whose
 * address the sign-in provider confirmed, never through a sign-up with a password.
 */
export const pendingShares = sqliteTable(
  "pending_shares",
  {
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: SHARE_ROLES }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.nodeId, table.email] }),
    index("pending_shares_email").on(table.email),
    check("pending_shares_role", sql`${table.role} in ('edit', 'view')`),
  ],
);

/**
 * Links that share a node with whoever opens them and has, or creates, an account: accepting one
 * adds a share with its role. A link holds until it expires or its owner deletes it; it also lets
 * someone create an account when sign-up is otherwise closed.
 */
export const invites = sqliteTable(
  "invites",
  {
    token: text("token").primaryKey(),
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    role: text("role", { enum: SHARE_ROLES }).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at").notNull(),
  },
  (table) => [
    index("invites_node").on(table.nodeId),
    check("invites_role", sql`${table.role} in ('edit', 'view')`),
  ],
);

export type NodeRow = typeof nodes.$inferSelect;
export type InviteRow = typeof invites.$inferSelect;
export type ShareRow = typeof shares.$inferSelect;
export type VersionRow = typeof versions.$inferSelect;

export const TOKEN_SCOPES = ["read", "write"] as const;

/**
 * Personal access tokens: how a program such as an MCP client acts for its user without a session.
 * Only the SHA-256 of a token is kept; the token itself is shown once, when it is made. A "read"
 * token may only look, a "write" token may do what its user may do. Deleting the row revokes it.
 */
export const accessTokens = sqliteTable(
  "access_tokens",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hash: text("hash").notNull(),
    scope: text("scope", { enum: TOKEN_SCOPES }).notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at"),
    lastUsedAt: timestamp("last_used_at"),
  },
  (table) => [
    uniqueIndex("access_tokens_hash").on(table.hash),
    index("access_tokens_user").on(table.userId),
    check("access_tokens_scope", sql`${table.scope} in ('read', 'write')`),
  ],
);

export type AccessTokenRow = typeof accessTokens.$inferSelect;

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

export type SignatureRequestRow = typeof signatureRequests.$inferSelect;
export type SignatureSignerRow = typeof signatureSigners.$inferSelect;
export type SignatureFieldRow = typeof signatureFields.$inferSelect;

/**
 * Was Schreibzeug über ein Konto weiß, das Better Auth nicht kennt: seine Rolle, ob es gesperrt ist,
 * und wann es sich zuletzt angemeldet hat. Eine eigene Tabelle, damit Better Auths `user` so bleibt,
 * wie sein Generator sie schreibt (auth-schema.ts). Fehlt die Zeile, ist das Konto ein gewöhnliches,
 * nicht gesperrtes, das sich noch nicht angemeldet hat (src/accounts/status.ts).
 */
export const accountStatus = sqliteTable(
  "account_status",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ACCOUNT_ROLES }).notNull().default("user"),
    lockedAt: timestamp("locked_at"),
    lastSignInAt: timestamp("last_sign_in_at"),
  },
  (table) => [check("account_status_role", sql`${table.role} in ('admin', 'user')`)],
);

/**
 * Die Sitzung des gemeinsamen Bearbeitens je Datei, mitgeschrieben, damit sie einen Neustart des
 * Servers übersteht (collab/journal.ts): offen, oder zuletzt mit ganz gespeichertem Protokoll
 * beendet (`ended_at`), damit Editoren sich in die nächste wiederherstellen können. Sperren und
 * Teilnehmende stehen nicht darin: Nach einem Neustart ist niemand verbunden, und wer zurückkommt,
 * meldet seine Sperren wieder an.
 */
export const collabSessions = sqliteTable("collab_sessions", {
  fileId: text("file_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  /** Die Version, die alle öffnen; das Protokoll gilt auf ihr. */
  baseVersion: integer("base_version").notNull(),
  key: text("key").notNull(),
  /** Die neueste Version, von der die Sitzung weiß, dass sie ihr Dokument hält (hub.ts `storedAt`). */
  storedVersion: integer("stored_version").notNull(),
  savedIndex: integer("saved_index").notNull(),
  nextIndexUser: integer("next_index_user").notNull(),
  editorType: integer("editor_type").notNull(),
  endedAt: timestamp("ended_at"),
});

/** Die Sitzungskennungen, die eine Sitzung vergeben hat (session.ts `Issued`), in ihrer Reihenfolge. */
export const collabSessionIds = sqliteTable(
  "collab_session_ids",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => collabSessions.fileId, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    account: text("account").notNull(),
    indexUser: integer("index_user").notNull(),
    seq: integer("seq").notNull(),
    /**
     * Wie lang das Protokoll war, als die Verbindung ging; leer, solange sie besteht. Bei einem
     * Neustart gehen alle: Ganz ist die Kopie derer, die noch da waren oder nach der letzten
     * Änderung gingen.
     */
    leftAt: integer("left_at"),
  },
  (table) => [primaryKey({ columns: [table.fileId, table.sessionId] })],
);

/** Das Protokoll einer offenen Sitzung, Änderung für Änderung (session.ts `StoredChange`). */
export const collabChanges = sqliteTable(
  "collab_changes",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => collabSessions.fileId, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    change: text("change").notNull(),
    /** Millisekunden, wie sdkjs sie vergleicht (`lastOtherSaveTime`). */
    time: integer("time").notNull(),
    user: text("user").notNull(),
    userOriginal: text("user_original").notNull(),
  },
  (table) => [primaryKey({ columns: [table.fileId, table.idx] })],
);
