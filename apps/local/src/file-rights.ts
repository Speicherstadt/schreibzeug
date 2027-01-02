import type { Stats } from "node:fs";
import { chmod, chown, stat } from "node:fs/promises";

/** Only the person: for content that takes the place of a file, until it has that file's rights. */
export const PRIVATE = 0o600;

/** What the owner, the group and everyone else may do, without setuid, setgid and sticky. */
const rightsIn = ({ mode }: Stats): number => mode & 0o777;

/** The group gets what everyone else has: it is not the group the rights were meant for. */
const withoutGroup = (rights: number): number => (rights & 0o707) | ((rights & 0o007) << 3);

/** Only who is in the group may give a file to it (chown(2)). */
const giveToGroup = (path: string, { uid }: Stats, gid: number): Promise<boolean> =>
  chown(path, uid, gid).then(
    () => true,
    () => false,
  );

/** Gives the file at `path` the group and the rights of `old`, never more. If that fails, it keeps those it has. */
export const takeRightsOf = async (path: string, old: Stats): Promise<void> => {
  const own = await stat(path);
  // The group first, or for a moment the wrong one could read it.
  const isItsGroup = own.gid === old.gid || (await giveToGroup(path, own, old.gid));
  const rights = isItsGroup ? rightsIn(old) : withoutGroup(rightsIn(old));
  // Windows and some drives know no such rights and tell the same for every file.
  if (rights !== rightsIn(own)) await chmod(path, rights);
};
