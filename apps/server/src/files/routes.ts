import { zValidator } from "@hono/zod-validator";
import {
  type ApiError,
  apiError,
  createBlankFileSchema,
  createFolderSchema,
  createInviteSchema,
  type FolderListing,
  ifMatchOf,
  keepVersionSchema,
  nodeIdSchema,
  nodeNameSchema,
  putShareSchema,
  readSessionSave,
  type SessionSave,
  type SessionSaves,
  type Storage,
  updateNodeSchema,
} from "@schreibzeug/files-api";
import { blankDocx, blankPptx, blankXlsx } from "@schreibzeug/ooxml";
import { type Context, Hono, type TypedResponse } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { JSONParsed } from "hono/utils/types";
import { z } from "zod";
import type { BlobStore } from "../blobs";
import type { Database } from "../db/database";
import type { Disk } from "../disk";
import { fail, failSchema, ok, type Result, statusOf } from "../result";
import { type AuthEnv, refuseReadToken } from "../session/context";
import * as invites from "./invites";
import { hasMedia, imageTypeOf, mediaNameOf, parseMediaName, recordImage } from "./media";
import * as repository from "./repository";
import { searchResults } from "./search";
import {
  contentDisposition,
  copyMarkFor,
  toFileNode,
  toFileVersion,
  toInvitation,
  toInvite,
  toSharedNode,
} from "./serialize";
import * as shares from "./shares";
import { usageOf } from "./storage";
import { createStoredFile } from "./store";
import { thinAfterSave, type VersionPolicy } from "./thinning";

export type FilesDeps = {
  db: Database;
  blobs: BlobStore;
  maxUploadBytes: number;
  /** The room left on the drive of the data folder (disk.ts). */
  disk: () => Promise<Disk | null>;
  /** Shares may wait for an address without an account (a sign-in provider confirms addresses). */
  pendingShares?: boolean;
  /** The collaboration relay, told of saves from its sessions (collab/hub.ts). */
  relay?: SessionSaves | undefined;
  /** Die Version, an der die offene Sitzung einer Datei begann (collab/hub.ts); das Ausdünnen lässt sie stehen. */
  baseVersion?: (fileId: string) => number | undefined;
  /**
   * Who may open what may have changed (a share, the trash, a move): the open editors' sockets are
   * checked again (app.ts).
   */
  onAccessChange?: () => void;
  /** "thin" (the default): older versions are thinned out after each save (thinning.ts). */
  versionPolicy?: VersionPolicy;
};

/** Every route acts for the signed-in user (`requireUser` in app.ts). */
const userOf = (c: Context<AuthEnv>) => c.var.user.id;

/** Ob die Anfrage mit einem persönlichen Zugangsschlüssel kam: die Version merkt es sich. */
export const savedVia = (c: Context<AuthEnv>) => ({ viaToken: c.var.via === "token" });

/** Validation failures in the same shape as every other API error. */
export const validate = <T extends "json" | "query" | "param" | "form", S extends z.ZodType>(
  target: T,
  schema: S,
) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const message = result.error.issues[0]?.message ?? "Ungültige Anfrage.";
      return c.json({ error: { kind: "invalid" as const, message } }, 400);
    }
  });

/**
 * What `respond` returns, written out: since hono 4.13.19 `JSONParsed` carries a recursion guard
 * (dist/types/utils/types.d.ts, `JSONParsedInner`), and the inferred type of the generic function
 * grew past what tsc serializes into the declaration file (TS7056). Same type as inferred, so the
 * typed client (`hc<AppType>`) sees no difference.
 */
type Responded<R> =
  | (Response & TypedResponse<JSONParsed<R>, 200 | 201, "json">)
  | (Response & TypedResponse<JSONParsed<{ error: ApiError }>, ReturnType<typeof statusOf>, "json">);

export const respond = <T, R>(
  c: Context,
  result: Result<T>,
  map: (value: T) => R,
  status: 200 | 201 = 200,
): Responded<R> => (result.ok ? c.json(map(result.value), status) : refuse(c, result.error));

/**
 * A refusal as `respond` sends it. For a route that ends with another answer: `respond` with a
 * failure would add a success branch to its type that the route never sends (hc<AppType>).
 */
export const refuse = (c: Context, error: ApiError) => c.json({ error }, statusOf(error.kind));

const idParam = z.object({ id: nodeIdSchema });
const tokenParam = z.object({ token: z.string().min(1).max(100) });
const parentQuery = z.object({ parent: z.union([z.literal("root"), nodeIdSchema]).default("root") });
const searchQuery = z.object({ q: z.string().trim().min(1, "Wonach soll gesucht werden?").max(200) });
const versionQuery = z.object({ version: z.coerce.number().int().positive().optional() });
const uploadForm = z.object({
  parentId: nodeIdSchema.optional(),
  file: z.instanceof(File, { message: "Keine Datei im Upload." }),
});

const mediaParam = z.object({ id: nodeIdSchema, name: z.string().max(100) });

/** Was ein Speichern über seine Sitzung sagt, mit dem Konto dazu: Die Kennung kann auch eine fremde sein (last-saver.ts). */
const savedBy = (account: string, header: (name: string) => string | undefined): SessionSave | null => {
  const save = readSessionSave(header);
  return save && { ...save, account };
};

/** The newest version now: another one may have been stored since the request came in. */
const newestOf = (db: Database, userId: string, id: string): number | undefined => {
  const file = repository.requireFile(db, userId, id, "edit");
  return file.ok ? (file.value.node.version ?? undefined) : undefined;
};

/** A new note or text file is empty: UTF-8 without a byte order mark (text-editor codec.ts). */
const empty = () => new Uint8Array();

const BLANK_FILES = {
  docx: { extension: ".docx", bytes: blankDocx },
  xlsx: { extension: ".xlsx", bytes: blankXlsx },
  pptx: { extension: ".pptx", bytes: blankPptx },
  md: { extension: ".md", bytes: empty },
  txt: { extension: ".txt", bytes: empty },
} as const;

/** Adds the extension the format needs, unless the name already has it. */
const withExtension = (name: string, extension: string) =>
  name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;

/**
 * What a link shares, for someone who opened it and may not be signed in yet: the page asks them
 * to sign in or create an account first. Mounted before the session check (app.ts).
 */
export const invitationRoutes = ({ db }: Pick<FilesDeps, "db">) =>
  new Hono().get("/invites/:token", validate("param", tokenParam), (c) =>
    respond(c, invites.findInvitation(db, c.req.valid("param").token), toInvitation),
  );

export const filesRoutes = ({
  db,
  blobs,
  maxUploadBytes,
  disk,
  pendingShares = false,
  relay,
  baseVersion = () => undefined,
  onAccessChange = () => {},
  versionPolicy = "thin",
}: FilesDeps) => {
  const thinned = thinAfterSave({ db, versionPolicy, baseVersion });

  /** A result of a change to who may open what; once it is done, the open sockets are checked. */
  const accessChanged = <T>(result: Result<T>): Result<T> => {
    if (result.ok) onAccessChange();
    return result;
  };

  const limit = bodyLimit({
    maxSize: maxUploadBytes,
    onError: (c) => c.json({ error: apiError("too_large", "file_too_large") }, 413),
  });

  const store = async (bytes: Uint8Array) => ({ size: bytes.byteLength, sha256: await blobs.put(bytes) });

  const createFile = (c: Context<AuthEnv>, parentId: string | null, name: string, bytes: Uint8Array) =>
    createStoredFile({ db, blobs }, userOf(c), { parentId, name, bytes, ...savedVia(c) });

  return (
    new Hono<AuthEnv>()
      .get("/nodes", validate("query", parentQuery), async (c) => {
        const { parent } = c.req.valid("query");
        const user = userOf(c);
        const folder = parent === "root" ? ok(null) : repository.findNode(db, user, parent);
        if (!folder.ok) return c.json({ error: folder.error }, statusOf(folder.error.kind));
        const found = folder.value;
        if (found && found.node.kind !== "folder") {
          return c.json({ error: apiError("not_a_folder", "not_a_folder") }, 422);
        }
        const [children, path] = await Promise.all([
          repository.listChildren(db, user, found),
          found ? repository.pathTo(db, user, found) : Promise.resolve([]),
        ]);
        return c.json({
          folder: found ? toFileNode(found) : null,
          path: path.map(toFileNode),
          children: children.map(toFileNode),
        } satisfies FolderListing);
      })
      .get("/nodes/:id", validate("param", idParam), async (c) =>
        respond(c, repository.findNode(db, userOf(c), c.req.valid("param").id), toFileNode),
      )
      .patch("/nodes/:id", validate("param", idParam), validate("json", updateNodeSchema), async (c) => {
        const { name, parentId } = c.req.valid("json");
        const update = {
          ...(name === undefined ? {} : { name }),
          ...(parentId === undefined ? {} : { parentId }),
        };
        const updated = repository.updateNode(db, userOf(c), c.req.valid("param").id, update);
        return respond(c, accessChanged(updated), toFileNode);
      })
      .post("/nodes/:id/trash", validate("param", idParam), async (c) =>
        respond(c, accessChanged(repository.trashNode(db, userOf(c), c.req.valid("param").id)), toFileNode),
      )
      .post("/nodes/:id/restore", validate("param", idParam), async (c) =>
        respond(c, accessChanged(repository.restoreNode(db, userOf(c), c.req.valid("param").id)), toFileNode),
      )
      .get("/trash", async (c) => c.json(repository.listTrash(db, userOf(c)).map(toFileNode)))
      .get("/recent", async (c) => c.json(repository.listRecent(db, userOf(c)).map(toFileNode)))
      .get("/storage", async (c) =>
        c.json<Storage>({ usage: usageOf(db, userOf(c)), disk: await disk(), uploadLimit: maxUploadBytes }),
      )
      .get("/search", validate("query", searchQuery), (c) =>
        c.json(searchResults(db, userOf(c), c.req.valid("query").q)),
      )
      .post("/folders", validate("json", createFolderSchema), async (c) =>
        respond(c, repository.createFolder(db, userOf(c), c.req.valid("json")), toFileNode, 201),
      )
      .post("/files", limit, validate("form", uploadForm), async (c) => {
        const { parentId, file } = c.req.valid("form");
        const name = nodeNameSchema.safeParse(file.name);
        if (!name.success) return respond(c, failSchema(name.error, "Ungültiger Name."), toFileNode);
        const bytes = new Uint8Array(await file.arrayBuffer());
        return respond(c, await createFile(c, parentId ?? null, name.data, bytes), toFileNode, 201);
      })
      .post("/files/blank", validate("json", createBlankFileSchema), async (c) => {
        const { parentId, name, format } = c.req.valid("json");
        const blank = BLANK_FILES[format];
        // The name is checked again with its extension: a name of 255 characters must not grow past it.
        const fullName = nodeNameSchema.safeParse(withExtension(name, blank.extension));
        if (!fullName.success) return respond(c, failSchema(fullName.error, "Ungültiger Name."), toFileNode);
        const created = await createFile(c, parentId, fullName.data, blank.bytes());
        return respond(c, created, toFileNode, 201);
      })
      .get("/files/:id/content", validate("param", idParam), validate("query", versionQuery), async (c) => {
        const found = repository.findVersion(
          db,
          userOf(c),
          c.req.valid("param").id,
          c.req.valid("query").version,
        );
        if (!found.ok) return c.json({ error: found.error }, statusOf(found.error.kind));
        const { file, version } = found.value;
        const bytes = await blobs.get(version.sha256);
        return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
          "content-type": file.mime ?? "application/octet-stream",
          "content-disposition": contentDisposition(file.name),
          "x-content-type-options": "nosniff",
          etag: `"${version.sha256}"`,
          "x-schreibzeug-version": String(version.number),
          "cache-control": "no-store",
        });
      })
      .put("/files/:id/content", limit, validate("param", idParam), async (c) => {
        const { id } = c.req.valid("param");
        // Authorize before the relay or the blob store sees anything, so a caller without edit
        // learns nothing from the file's session state; addVersion checks again after the awaits.
        const access = repository.requireFile(db, userOf(c), id, "edit");
        if (!access.ok) return c.json({ error: access.error }, statusOf(access.error.kind));
        // A save made over a version (files-api ifMatchOf) goes through only while that one is newest.
        const over = ifMatchOf(c.req.header("if-match"));
        if (over === undefined) return respond(c, fail("invalid", "bad_if_match"), toFileNode);
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const content = await store(bytes);
        // From here to `stored` nothing waits, so no other save comes in between.
        const sessionSave = savedBy(userOf(c), (name) => c.req.header(name));
        if (sessionSave && relay && !relay.begin(id, sessionSave, newestOf(db, userOf(c), id)))
          return respond(c, fail("conflict", "session_gone"), toFileNode);
        let saved: ReturnType<typeof repository.addVersion>;
        try {
          saved = repository.addVersion(db, userOf(c), id, content, { over, ...savedVia(c) });
        } catch (error) {
          if (sessionSave) relay?.abandon(id); // a begun save always ends (saves.ts `begin`)
          throw error;
        }
        const version = saved.ok ? saved.value.node.version : null;
        if (sessionSave && version !== null) relay?.stored(id, version, sessionSave);
        else if (sessionSave) relay?.abandon(id);
        return respond(c, thinned(saved), toFileNode);
      })
      // An image added while editing (media.ts): whoever may change the file may add one, whoever
      // may see it may load it, and only the images put into this file. The engine refers to one by
      // its URL until the file is saved.
      .post("/files/:id/media", limit, validate("param", idParam), async (c) => {
        const file = repository.requireFile(db, userOf(c), c.req.valid("param").id, "edit");
        if (!file.ok) return c.json({ error: file.error }, statusOf(file.error.kind));
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const type = imageTypeOf(bytes);
        if (!type) return c.json({ error: apiError("invalid", "not_an_image") }, 400);
        const sha256 = await blobs.put(bytes);
        const recorded = recordImage(db, userOf(c), file.value.node.id, sha256);
        return respond(c, recorded, () => ({ name: mediaNameOf(sha256, type) }), 201);
      })
      .get("/files/:id/media/:name", validate("param", mediaParam), async (c) => {
        const { id, name } = c.req.valid("param");
        const file = repository.requireFile(db, userOf(c), id, "view");
        if (!file.ok) return c.json({ error: file.error }, statusOf(file.error.kind));
        const parsed = parseMediaName(name);
        const media = parsed && hasMedia(db, id, parsed.sha256) ? parsed : null;
        const bytes = media && (await blobs.get(media.sha256).catch(() => null));
        if (!media || !bytes) return c.json({ error: apiError("not_found", "image_not_found") }, 404);
        return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
          "content-type": media.type.mime,
          "x-content-type-options": "nosniff",
          "cache-control": "private, max-age=31536000, immutable",
        });
      })
      .post("/files/:id/copy", validate("param", idParam), (c) =>
        respond(
          c,
          repository.copyFile(db, userOf(c), c.req.valid("param").id, copyMarkFor(c), savedVia(c)),
          toFileNode,
          201,
        ),
      )
      .post(
        "/files/:id/versions/:number/restore",
        validate("param", z.object({ id: nodeIdSchema, number: z.coerce.number().int().positive() })),
        async (c) => {
          const { id, number } = c.req.valid("param");
          const restored = repository.restoreVersion(db, userOf(c), id, number, savedVia(c));
          return respond(c, thinned(restored), toFileNode);
        },
      )
      .patch(
        "/files/:id/versions/:number",
        validate("param", z.object({ id: nodeIdSchema, number: z.coerce.number().int().positive() })),
        validate("json", keepVersionSchema),
        (c) => {
          const { id, number } = c.req.valid("param");
          const { kept } = c.req.valid("json");
          return respond(c, repository.keepVersion(db, userOf(c), id, number, kept), toFileVersion);
        },
      )
      .get("/nodes/:id/shares", validate("param", idParam), async (c) =>
        respond(c, shares.listShares(db, userOf(c), c.req.valid("param").id), (list) => list),
      )
      .put("/nodes/:id/shares", validate("param", idParam), validate("json", putShareSchema), async (c) =>
        respond(
          c,
          accessChanged(
            shares.putShare(db, userOf(c), c.req.valid("param").id, c.req.valid("json"), {
              pending: pendingShares,
            }),
          ),
          (list) => list,
        ),
      )
      .delete(
        "/nodes/:id/shares/:userId",
        validate("param", z.object({ id: nodeIdSchema, userId: z.string().min(1) })),
        async (c) => {
          const { id, userId } = c.req.valid("param");
          return respond(c, accessChanged(shares.removeShare(db, userOf(c), id, userId)), (list) => list);
        },
      )
      .get("/nodes/:id/invites", refuseReadToken, validate("param", idParam), (c) =>
        respond(c, invites.listInvites(db, userOf(c), c.req.valid("param").id), (list) => list.map(toInvite)),
      )
      .post("/nodes/:id/invites", validate("param", idParam), validate("json", createInviteSchema), (c) =>
        respond(
          c,
          invites.createInvite(db, userOf(c), c.req.valid("param").id, c.req.valid("json")),
          toInvite,
          201,
        ),
      )
      .delete(
        "/nodes/:id/invites/:token",
        validate("param", z.object({ id: nodeIdSchema, token: z.string().min(1) })),
        (c) => {
          const { id, token } = c.req.valid("param");
          return respond(c, invites.removeInvite(db, userOf(c), id, token), () => null);
        },
      )
      .post("/invites/:token/accept", validate("param", tokenParam), (c) =>
        respond(c, invites.acceptInvite(db, userOf(c), c.req.valid("param").token), toFileNode),
      )
      .get("/shared", async (c) => c.json(shares.listSharedWithMe(db, userOf(c)).map(toSharedNode)))
      .get("/files/:id/versions", validate("param", idParam), async (c) =>
        respond(c, repository.listVersions(db, userOf(c), c.req.valid("param").id), (rows) =>
          rows.map(toFileVersion),
        ),
      )
  );
};
