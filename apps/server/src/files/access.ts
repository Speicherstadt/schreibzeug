import type { Role } from "@schreibzeug/files-api";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { type NodeRow, nodes, shares } from "../db/schema";
import { fail, ok, type Result } from "../result";

/** The signed-in user's id: every call acts for someone. */
export type UserId = string;

const RANK: Record<Role, number> = { view: 1, edit: 2, owner: 3 };

/** The stronger of two roles. */
export const strongest = (a: Role, b: Role): Role => (RANK[a] >= RANK[b] ? a : b);

/** Whether `role` allows what `needed` stands for. */
export const allows = (role: Role, needed: Role): boolean => RANK[role] >= RANK[needed];

/** A node with what the user may do with it. */
export type Accessible = { node: NodeRow; role: Role };

const active = isNull(nodes.trashedAt);

/**
 * The user's role on a node outside the trash: owner, or the strongest share on the node or on any
 * folder above it; null when there is none. The chain of folders is read in one query.
 */
export const roleOf = (db: Queryable, user: UserId, id: string): Accessible | null => {
  const node = db
    .select()
    .from(nodes)
    .where(and(eq(nodes.id, id), active))
    .get();
  if (!node) return null;
  if (node.ownerId === user) return { node, role: "owner" };
  // db.all, not db.get: drizzle's bun-sqlite get() returns the values without their names.
  const [row] = db.all<{ role: "edit" | "view" | null }>(sql`
    with recursive chain as (
      select id, parent_id from ${nodes} where id = ${id}
      union all
      select n.id, n.parent_id from ${nodes} n join chain c on n.id = c.parent_id
    )
    select case max(case s.role when 'edit' then 2 when 'view' then 1 end)
      when 2 then 'edit' when 1 then 'view' end as role
    from chain join ${shares} s on s.node_id = chain.id and s.user_id = ${user}`);
  return row?.role ? { node, role: row.role } : null;
};

/**
 * A node the user may use as `needed` asks. Someone without any access learns nothing: for them
 * the node does not exist. Someone who may look but not change gets "forbidden".
 */
export const requireRole = (db: Queryable, user: UserId, id: string, needed: Role): Result<Accessible> => {
  const access = roleOf(db, user, id);
  if (!access) return fail("not_found", "not_found");
  if (!allows(access.role, needed)) {
    return fail("forbidden", needed === "owner" ? "owner_only" : "view_only");
  }
  return ok(access);
};

/** The roles shares give the user directly on some nodes, for listing children that have their own. */
export const directRoles = (db: Queryable, user: UserId, ids: string[]): Map<string, Role> => {
  if (ids.length === 0) return new Map();
  const rows = db
    .select({ nodeId: shares.nodeId, role: shares.role })
    .from(shares)
    .where(and(eq(shares.userId, user), inArray(shares.nodeId, ids)))
    .all();
  return new Map(rows.map((row) => [row.nodeId, row.role]));
};
