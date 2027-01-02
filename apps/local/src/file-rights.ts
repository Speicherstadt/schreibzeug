import type { Stats } from "node:fs";
import { chmod, chown, stat } from "node:fs/promises";

/** Only the person: for content that takes the place of a file, until it has that file's rights. */
export const PRIVATE = 0o600;

/** What the owner, the group and everyone else may do, without setuid, setgid and sticky. */
const rightsIn = ({ mode }: Stats): number => mode & 0o777;

/**
 * For a file with another group than before: only what both the old group and everyone else had. Who was in the old
 * group now counts as everyone else, and the new group was part of everyone else.
 */
const withoutGroup = (rights: number): number => {
  const shared = (rights >> 3) & rights & 0o007;
  return (rights & 0o700) | (shared << 3) | shared;
};

/** Only who is in the group may give a file to it (chown(2)). */
const giveToGroup = (path: string, { uid }: Stats, gid: number): Promise<boolean> =>
  chown(path, uid, gid).then(
    () => true,
    () => false,
  );

/**
 * Gives the file at `path` the group and the rights of `old`, as far as the mode tells them: with an access control
 * list, Linux tells its mask for the group (acl(5)). If that fails, the file keeps those it has.
 */
export const takeRightsOf = async (path: string, old: Stats): Promise<void> => {
  // The mode there only says whether the file is read-only, and then it could not be renamed.
  if (process.platform === "win32") return;
  const own = await stat(path);
  // The group first, or for a moment the wrong one could read it.
  const isItsGroup = own.gid === old.gid || (await giveToGroup(path, own, old.gid));
  const rights = isItsGroup ? rightsIn(old) : withoutGroup(rightsIn(old));
  // Some drives know no such rights and tell the same for every file.
  if (rights !== rightsIn(own)) await chmod(path, rights);
};
