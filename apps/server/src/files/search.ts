import { SEARCH_LIMIT, type SearchResult } from "@schreibzeug/files-api";
import { inArray, sql } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { type NodeRow, nameKey, nodes, shares } from "../db/schema";
import { directRoles, strongest, type UserId } from "./access";
import { toFileNode } from "./serialize";

/** LIKE's wildcards in what someone typed, taken literally (escaped with "\"). */
const likeLiteral = (text: string): string => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/**
 * Nodes outside the trash whose name contains `query`, ignoring case: the user's own, and what lies
 * in or below what others shared with them. Files first, newest change first.
 */
const searchIds = (db: Queryable, user: UserId, query: string, limit: number): string[] => {
  const pattern = `%${likeLiteral(nameKey(query))}%`;
  const rows = db.all<{ id: string }>(sql`
    with recursive shared(id) as (
      select node_id from ${shares} where user_id = ${user}
      union
      select n.id from ${nodes} n join shared s on n.parent_id = s.id
    )
    select n.id from ${nodes} n
    where n.trashed_at is null
      and (n.owner_id = ${user} or n.id in (select id from shared))
      and n.name_key like ${pattern} escape '\\'
    order by n.kind = 'file' desc, n.updated_at desc
    limit ${limit}`);
  return rows.map(({ id }) => id);
};

/** The nodes and every folder above them, by id; folders they have in common are read once. */
const withFoldersAbove = (db: Queryable, ids: string[]): Map<string, NodeRow> => {
  const above = db.all<{ id: string }>(sql`
    with recursive above(id, parent_id) as (
      select id, parent_id from ${nodes} where ${inArray(sql`id`, ids)}
      union
      select n.id, n.parent_id from ${nodes} n join above a on n.id = a.parent_id
    )
    select id from above`);
  const rows = db
    .select()
    .from(nodes)
    .where(
      inArray(
        nodes.id,
        above.map(({ id }) => id),
      ),
    )
    .all();
  return new Map(rows.map((row) => [row.id, row]));
};

/** The folders from the top down to and including `node`. */
const chainOf = (all: Map<string, NodeRow>, node: NodeRow): NodeRow[] => {
  const parent = node.parentId ? all.get(node.parentId) : undefined;
  return parent ? [...chainOf(all, parent), node] : [node];
};

/**
 * GET /search: the hits for `query`, each with the user's role on it (access.ts `roleOf`) and the
 * names of the folders it lies in, as far up as the user can see (repository.ts `pathTo`); at most
 * one more than SEARCH_LIMIT: that one only says that the list was cut. The number of queries does
 * not depend on the number of hits.
 */
export const searchResults = (db: Queryable, user: UserId, query: string): SearchResult[] => {
  const ids = searchIds(db, user, query, SEARCH_LIMIT + 1);
  if (ids.length === 0) return [];
  const all = withFoldersAbove(db, ids);
  const shared = directRoles(db, user, [...all.keys()]);
  return ids.flatMap((id) => {
    const node = all.get(id);
    if (!node) return [];
    const chain = chainOf(all, node);
    const folders = chain.slice(0, -1).map(({ name }) => name);
    if (node.ownerId === user) return [{ ...toFileNode({ node, role: "owner" }), path: folders }];
    const roles = chain.flatMap((each) => shared.get(each.id) ?? []);
    if (roles.length === 0) return [];
    const top = chain.findIndex((each) => shared.has(each.id));
    return [{ ...toFileNode({ node, role: roles.reduce(strongest) }), path: folders.slice(top) }];
  });
};
