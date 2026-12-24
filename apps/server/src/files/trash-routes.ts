import { nodeIdSchema } from "@schreibzeug/files-api";
import { Hono } from "hono";
import { z } from "zod";
import { ok } from "../result";
import type { AuthEnv } from "../session/context";
import { type FilesDeps, respond, validate } from "./routes";
import { deleteFromTrash, emptyTrash } from "./trash";

const idParam = z.object({ id: nodeIdSchema });

/** Endgültig löschen: ein Eintrag des eigenen Papierkorbs, oder alles darin (trash.ts). */
export const trashRoutes = ({ db, onAccessChange = () => {} }: Pick<FilesDeps, "db" | "onAccessChange">) =>
  new Hono<AuthEnv>()
    .delete("/nodes/:id", validate("param", idParam), (c) => {
      const deleted = deleteFromTrash(db, c.var.user.id, c.req.valid("param").id);
      if (deleted.ok) onAccessChange();
      return respond(c, deleted, () => null);
    })
    .delete("/trash", (c) => {
      emptyTrash(db, c.var.user.id);
      onAccessChange();
      return respond(c, ok(null), () => null);
    });
