import type { FileNode, Share, ShareRole } from "@schreibzeug/files-api";
import { X } from "lucide-react";
import { initialsOf } from "../account/initials";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { mayHaveWorked } from "../api/lost";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { Failure } from "../ui/failure";
import { RoleSelect } from "./role-select";
import { useShareMutation } from "./use-share-mutation";

/** The line under a name: the address, and what is not settled about it. */
export const detailOf = ({ email, pending, unverified }: Share): string => {
  if (pending) return m.share_dialog_pending();
  return unverified ? m.share_dialog_unverified({ email }) : email;
};

/**
 * Eine Person, mit der geteilt ist: ihr Recht und das Entfernen. Jede Zeile sendet für sich und sagt selbst, was
 * nicht ging: In einer langen Liste wäre eine Meldung darüber nicht zu sehen, und bei zwei Personen kurz
 * nacheinander ginge der erste Fehler verloren.
 */
export const ShareRow = ({ node, entry }: { node: FileNode; entry: Share }) => {
  const { commands } = useFiles();
  const { name } = entry;
  const change = useShareMutation(node.id, (role: ShareRole) => commands.share(node.id, entry.email, role));
  const remove = useShareMutation(node.id, () => commands.unshare(node.id, entry.userId));
  const changeFailure = (error: Error) =>
    mayHaveWorked(change)
      ? m.share_dialog_change_unsure({ name })
      : m.share_dialog_change_failed({ name, reason: messageOf(error) });
  const removeFailure = (error: Error) =>
    mayHaveWorked(remove)
      ? m.share_dialog_remove_unsure({ name })
      : m.share_dialog_remove_failed({ name, reason: messageOf(error) });
  const failure = change.isError
    ? changeFailure(change.error)
    : remove.isError
      ? removeFailure(remove.error)
      : null;
  return (
    <li
      data-share={entry.email}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border)] py-2 last:border-b-0"
    >
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-xs font-semibold"
      >
        {initialsOf(name)}
      </span>
      {/* Mindestens 10rem für den Namen; am Handy rücken Recht und Entfernen in die nächste Zeile. */}
      <span className="flex min-w-0 flex-[1_1_10rem] flex-col">
        <span className="truncate text-sm font-medium">{name}</span>
        <span
          className="truncate text-xs text-[var(--muted-foreground)]"
          title={entry.unverified ? m.share_dialog_unverified_hint() : undefined}
        >
          {detailOf(entry)}
        </span>
      </span>
      <span className="ml-auto flex items-center gap-3">
        <RoleSelect
          value={entry.role}
          label={m.share_dialog_role_of({ name })}
          disabled={remove.isPending}
          onChange={(role) => {
            remove.reset();
            change.mutate([role]);
          }}
        />
        <Button
          variant="ghost"
          className={TOUCH_SIZE}
          aria-label={m.share_dialog_remove({ name })}
          disabled={change.isPending || remove.isPending}
          onClick={() => {
            change.reset();
            remove.mutate([]);
          }}
        >
          <X size={15} />
        </Button>
      </span>
      {failure && <Failure className="w-full [overflow-wrap:anywhere]">{failure}</Failure>}
    </li>
  );
};
