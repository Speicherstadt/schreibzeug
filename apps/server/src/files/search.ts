import { SEARCH_LIMIT, type SearchResult } from "@schreibzeug/files-api";
import { sql } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { nameKey, nodes, shares } from "../db/schema";
import { type Accessible, roleOf, type UserId } from "./access";
import { pathTo } from "./repository";
import { toFileNode } from "./serialize";

/** LIKE's wildcards in what someone typed, taken literally (escaped with "\"). */
const likeLiteral = (text: string): string => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/**
 * Nodes outside the trash whose name contains `query`, ignoring case: the user's own, and what lies
 * in or below what others shared with them. Files first, newest change first.
 */
const searchNodes = (db: Queryable, user: UserId, query: string, limit: number): Accessible[] => {
  const pattern = `%${likeLiteral(nameKey(query))}%`;
  const ids = db.all<{ id: string }>(sql`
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
  return ids.flatMap(({ id }) => {
    const found = roleOf(db, user, id);
    return found ? [found] : [];
  });
};

/** The names of the folders `found` lies in, as far up as the user can see (repository.ts `pathTo`). */
const folderNamesOf = (db: Queryable, user: UserId, found: Accessible): string[] => {
  const parent = found.node.parentId ? roleOf(db, user, found.node.parentId) : null;
  return parent ? pathTo(db, user, parent).map(({ node }) => node.name) : [];
};

/**
 * GET /search: the hits for `query`, each with the folders it lies in, at most one more than
 * SEARCH_LIMIT: that one only says that the list was cut.
 */
export const searchResults = (db: Queryable, user: UserId, query: string): SearchResult[] =>
  searchNodes(db, user, query, SEARCH_LIMIT + 1).map((found) => ({
    ...toFileNode(found),
    path: folderNamesOf(db, user, found),
  }));
