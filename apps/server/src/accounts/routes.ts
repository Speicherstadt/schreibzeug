import { type Me, setAccountLockSchema, setAccountRoleSchema } from "@schreibzeug/files-api";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { requireSession } from "../auth/middleware";
import type { Database } from "../db/database";
import { refuse as refuseError, respond, validate } from "../files/routes";
import { type AuthEnv, refuse } from "../session/context";
import { createResetLink, type StoreVerification } from "./reset-links";
import { accountRoleOf, listAccounts, setLocked, setRole } from "./status";

export type AccountDeps = {
  db: Database;
  /** Better Auths Speicher für Kennungen, mit seinem `storeIdentifier` (auth.ts). */
  storeVerification: StoreVerification;
  /** Beendet alle Sitzungen eines Kontos und schließt seine Sockets (app.ts). */
  signOutEverywhere: (userId: string) => Promise<void>;
};

/** Better Auths Ids sind zufällige Zeichenketten, keine UUIDs. */
const accountParam = z.object({ id: z.string().min(1).max(64) });

/** Nur für Admins; davor `requireSession`, so dass ein Zugangsschlüssel nie Konten verwaltet. */
const requireAdmin = (db: Database) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    if (accountRoleOf(db, c.var.user.id) !== "admin") return refuse(c, 403, "admin_only");
    await next();
  });

/**
 * `/api/me` sagt der App, wer angemeldet ist und mit welcher Rolle. `/api/admin/accounts` ist die
 * Seite „Konten“ (#153): nur für Admins, nur angemeldet in der App.
 */
export const accountRoutes = ({ db, storeVerification, signOutEverywhere }: AccountDeps) =>
  new Hono<AuthEnv>()
    .get("/me", (c) => c.json<Me>({ ...c.var.user, role: accountRoleOf(db, c.var.user.id) }))
    .use("/admin/*", requireSession, requireAdmin(db))
    .get("/admin/accounts", (c) => c.json(listAccounts(db)))
    .put(
      "/admin/accounts/:id/role",
      validate("param", accountParam),
      validate("json", setAccountRoleSchema),
      (c) =>
        respond(c, setRole(db, c.var.user.id, c.req.valid("param").id, c.req.valid("json").role), () => null),
    )
    .put(
      "/admin/accounts/:id/lock",
      validate("param", accountParam),
      validate("json", setAccountLockSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        const { locked } = c.req.valid("json");
        const result = setLocked(db, c.var.user.id, id, locked);
        if (!result.ok) return refuseError(c, result.error);
        // Erst gesperrt, dann abgemeldet: Eine Anmeldung dazwischen scheitert schon an der Sperre (auth.ts).
        if (locked) await signOutEverywhere(id);
        return c.json(null);
      },
    )
    .post("/admin/accounts/:id/reset-link", validate("param", accountParam), async (c) =>
      respond(c, await createResetLink(db, storeVerification, c.req.valid("param").id), (link) => link, 201),
    );
