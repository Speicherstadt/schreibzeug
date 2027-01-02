import { zValidator } from "@hono/zod-validator";
import {
  apiError,
  createBlankFileSchema,
  createFolderSchema,
  type FileNode,
  ifMatchOf,
  nodeIdSchema,
  nodeNameSchema,
  readSessionSave,
  type ServerInfo,
  type SessionSave,
  type Storage,
  updateNodeSchema,
} from "@schreibzeug/files-api";
import { blankDocx, blankPptx, blankXlsx } from "@schreibzeug/ooxml";
import type { BlobStore } from "@schreibzeug/server/blobs";
import { admit } from "@schreibzeug/server/collab/admission";
import { createHub, type Hub, type HubDeps } from "@schreibzeug/server/collab/hub";
import { collabRoutes } from "@schreibzeug/server/collab/routes";
import type { Disk } from "@schreibzeug/server/disk";
import { imageTypeOf, mediaNameOf, parseMediaName } from "@schreibzeug/server/files/media";
import { contentDisposition, copyMarkFor } from "@schreibzeug/server/files/serialize";
import { fail, failSchema, type Result, statusOf } from "@schreibzeug/server/result";
import type { AuthEnv } from "@schreibzeug/server/session/context";
import { type Context, type Handler, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { UpgradeWebSocket } from "hono/ws";
import { z } from "zod";
import { isFull } from "./disk-errors";
import type { Folder } from "./folder";
import { createSessionBases } from "./session-bases";

/** The one person using the computer, in place of an account. */
export type LocalUser = { id: string; name: string };

/**
 * Who may use the API: `/local/unlock` and the check before every other route. On the computer
 * that is the desktop app's key (gate.ts `tokenGate`); the demo in the browser lets everyone in,
 * as the page itself is the server there (apps/web src/demo).
 */
export type LocalGate = { unlock: Handler; require: MiddlewareHandler };

export type LocalDeps = {
  folder: Folder;
  /** What the root is called in the app, e.g. "Dokumente". */
  rootName: string;
  user: LocalUser;
  gate: LocalGate;
  /** Images added while editing; they are part of the file once it is saved. */
  media: BlobStore;
  maxUploadBytes: number;
  /** The room left on the drive of the folder (server disk.ts). */
  disk: () => Promise<Disk | null>;
  collab?: { hub: Hub; upgradeWebSocket: UpgradeWebSocket };
  log?: (message: string, error: unknown) => void;
};

/**
 * The hub's access check (server collab/hub.ts `HubDeps.access`) for one person's own files: a
 * file there is theirs, at the version it has now.
 */
export const ownerAccess =
  (folder: Folder): HubDeps["access"] =>
  async (fileId) => {
    const file = await folder.findFile(fileId);
    return file.ok && file.value.version !== null ? { version: file.value.version, role: "owner" } : null;
  };

/** The hub for such a folder. It keeps no older versions: what a late copy replaced would be gone. */
export const localHub = (folder: Folder, deps: Omit<HubDeps, "access" | "keepsVersions"> = {}): Hub =>
  createHub({ ...deps, access: ownerAccess(folder), keepsVersions: false });

/** Whoever has the file open learns at once that it is gone, not only with the next save. */
const trashAndTell = async (folder: Folder, hub: Hub | undefined, id: string): Promise<Result<FileNode>> => {
  const trashed = await folder.trash(id);
  if (trashed.ok) await hub?.revalidate();
  return trashed;
};

type Saving = { folder: Folder; hub: Hub | undefined; id: string; save: SessionSave | null };

/** Writes the file if the relay takes the version, and tells it what came of it (server files/session-save.ts). */
const writeThroughRelay = async (
  { folder, hub, id, save }: Saving,
  bytes: Uint8Array,
  over: string | null,
): Promise<Result<FileNode>> => {
  const admitted = admit(hub, id, save, folder.versionOf(id));
  if (!admitted.ok) return admitted;
  const written = await folder.write(id, bytes, over).catch((error: unknown) => {
    admitted.value(null);
    throw error;
  });
  admitted.value(written.ok ? written.value.version : null);
  return written;
};

const validate = <T extends "json" | "query" | "param" | "form", S extends z.ZodType>(target: T, schema: S) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const message = result.error.issues[0]?.message ?? "Ungültige Anfrage.";
      return c.json({ error: { kind: "invalid" as const, message } }, 400);
    }
  });

const respond = <T>(c: Context, result: Result<T>, status: 200 | 201 = 200) =>
  result.ok
    ? c.json(result.value as object, status)
    : c.json({ error: result.error }, statusOf(result.error.kind));

/** A full drive can stop whatever was to be written: a file, a folder, an image added while editing. */
const unexpected = (error: unknown) => fail("internal", isFull(error) ? "disk_full" : "internal");

const idParam = z.object({ id: nodeIdSchema });
const parentQuery = z.object({ parent: z.union([z.literal("root"), nodeIdSchema]).default("root") });
const uploadForm = z.object({
  parentId: nodeIdSchema.optional(),
  file: z.instanceof(File, { message: "Keine Datei im Upload." }),
});
const mediaParam = z.object({ id: nodeIdSchema, name: z.string().max(100) });
const versionQuery = z.object({ version: z.coerce.number().int().positive().optional() });

const empty = () => new Uint8Array();

const BLANK_FILES = {
  docx: { extension: ".docx", bytes: blankDocx },
  xlsx: { extension: ".xlsx", bytes: blankXlsx },
  pptx: { extension: ".pptx", bytes: blankPptx },
  md: { extension: ".md", bytes: empty },
  txt: { extension: ".txt", bytes: empty },
} as const;

const withExtension = (name: string, extension: string) =>
  name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;

/**
 * The part of the server's API (apps/server src/files/routes.ts) the app needs for files on this
 * computer, in the same shapes. What only makes sense with accounts (sharing, links, versions to go
 * back to, a trash of our own) answers as empty or not there; the app hides it (`/api/info`).
 */
export const createLocalApp = ({
  folder,
  rootName,
  user,
  gate,
  media,
  maxUploadBytes,
  disk,
  collab,
  log = console.error,
}: LocalDeps) => {
  const sessionBases = createSessionBases((fileId) => {
    const session = collab?.hub.session(fileId);
    const generation = collab?.hub.generation(fileId);
    return session && generation !== undefined
      ? { generation, baseVersion: session.baseVersion, changes: session.changes.length }
      : undefined;
  });
  const limit = bodyLimit({
    maxSize: maxUploadBytes,
    onError: (c) => c.json({ error: apiError("too_large", "file_too_large") }, 413),
  });
  const sessionUser = { ...user, email: "" };
  const asUser = createMiddleware<AuthEnv>(async (c, next) => {
    c.set("user", sessionUser);
    await next();
  });

  return (
    new Hono<AuthEnv>()
      .basePath("/api")
      .get("/health", (c) => c.json({ ok: true }))
      .get("/local/unlock", gate.unlock)
      .use(gate.require)
      .use(asUser)
      .get("/info", (c) => c.json({ mode: "local", rootName } satisfies ServerInfo))
      // Better Auth's session reply (better-auth api/routes/session.ts getSession), for the app's
      // account client; there is nobody to sign in or out here.
      .get("/auth/get-session", (c) =>
        c.json({ session: { id: "local", userId: user.id }, user: { ...sessionUser, emailVerified: true } }),
      )
      .get("/nodes", validate("query", parentQuery), async (c) => {
        const { parent } = c.req.valid("query");
        return respond(c, await folder.listing(parent === "root" ? null : parent));
      })
      .get("/nodes/:id", validate("param", idParam), async (c) => {
        const found = await folder.find(c.req.valid("param").id);
        if (!found.ok) return respond(c, found);
        const { path: _, ...node } = found.value;
        return c.json(node);
      })
      .patch("/nodes/:id", validate("param", idParam), validate("json", updateNodeSchema), async (c) => {
        const { name, parentId } = c.req.valid("json");
        const update = {
          ...(name === undefined ? {} : { name }),
          ...(parentId === undefined ? {} : { parentId }),
        };
        return respond(c, await folder.update(c.req.valid("param").id, update));
      })
      .post("/nodes/:id/trash", validate("param", idParam), async (c) =>
        respond(c, await trashAndTell(folder, collab?.hub, c.req.valid("param").id)),
      )
      .get("/trash", (c) => c.json([]))
      .get("/shared", (c) => c.json([]))
      .get("/recent", async (c) => respond(c, await folder.recent()))
      // No versions or trash of our own to count; the drive is what can run full.
      .get("/storage", async (c) =>
        c.json({ usage: null, disk: await disk(), uploadLimit: maxUploadBytes } satisfies Storage),
      )
      .post("/folders", validate("json", createFolderSchema), async (c) => {
        const { parentId, name } = c.req.valid("json");
        return respond(c, await folder.createFolder(parentId, name), 201);
      })
      .post("/files", limit, validate("form", uploadForm), async (c) => {
        const { parentId, file } = c.req.valid("form");
        const name = nodeNameSchema.safeParse(file.name);
        if (!name.success) return respond(c, failSchema(name.error, "Ungültiger Name."));
        const bytes = new Uint8Array(await file.arrayBuffer());
        return respond(c, await folder.createFile(parentId ?? null, name.data, bytes), 201);
      })
      .post("/files/blank", validate("json", createBlankFileSchema), async (c) => {
        const { parentId, name, format } = c.req.valid("json");
        const blank = BLANK_FILES[format];
        // The name is checked again with its extension: a name of 255 characters must not grow past it.
        const fullName = nodeNameSchema.safeParse(withExtension(name, blank.extension));
        if (!fullName.success) return respond(c, failSchema(fullName.error, "Ungültiger Name."));
        return respond(c, await folder.createFile(parentId, fullName.data, blank.bytes()), 201);
      })
      // The file as it is on disk now, or the version an editing session started at (sessionBases).
      .get("/files/:id/content", validate("param", idParam), validate("query", versionQuery), async (c) => {
        const { id } = c.req.valid("param");
        const read = await folder.read(id);
        if (!read.ok) return respond(c, read);
        const { node } = read.value;
        const bytes = sessionBases.bytesOf(id, c.req.valid("query").version, node.version, read.value.bytes);
        if (!bytes) return respond(c, fail("not_found", "version_gone_here"));
        return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
          "content-type": node.mime ?? "application/octet-stream",
          "content-disposition": contentDisposition(node.name),
          "x-schreibzeug-version": String(node.version),
          "cache-control": "no-store",
        });
      })
      .put("/files/:id/content", limit, validate("param", idParam), async (c) => {
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const { id } = c.req.valid("param");
        const over = ifMatchOf(c.req.header("if-match"));
        if (over === undefined) return respond(c, fail("invalid", "bad_if_match"));
        const save = readSessionSave((name) => c.req.header(name));
        return respond(c, await writeThroughRelay({ folder, hub: collab?.hub, id, save }, bytes, over));
      })
      .post("/files/:id/copy", validate("param", idParam), async (c) =>
        respond(c, await folder.copy(c.req.valid("param").id, copyMarkFor(c)), 201),
      )
      .get("/files/:id/versions", validate("param", idParam), (c) => c.json([]))
      .post("/files/:id/media", limit, validate("param", idParam), async (c) => {
        const file = await folder.findFile(c.req.valid("param").id);
        if (!file.ok) return respond(c, file);
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const type = imageTypeOf(bytes);
        if (!type) return respond(c, fail("invalid", "not_an_image"));
        return c.json({ name: mediaNameOf(await media.put(bytes), type) }, 201);
      })
      .get("/files/:id/media/:name", validate("param", mediaParam), async (c) => {
        const parsed = parseMediaName(c.req.valid("param").name);
        const bytes = parsed && (await media.get(parsed.sha256).catch(() => null));
        if (!parsed || !bytes) return respond(c, fail("not_found", "image_not_found"));
        return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
          "content-type": parsed.type.mime,
          "cache-control": "private, max-age=31536000, immutable",
        });
      })
      .route("/", collab ? collabRoutes(collab) : new Hono<AuthEnv>())
      .all("*", (c) => respond(c, fail("not_found", "server_only")))
      .onError((error, c) => {
        if (!isFull(error)) log("[local]", error);
        return respond(c, unexpected(error));
      })
  );
};
