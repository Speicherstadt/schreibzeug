import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { authorLabel } from "../files/version-view";
import { formatDayTime } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";

/**
 * Über einer älteren Version, die der Editor nur zeigt (`/edit/:id?version=n`): welche es ist, von
 * wann und von wem, und die Wege hinaus: sie wiederherstellen (wer bearbeiten darf) oder zurück
 * zur aktuellen.
 */
export const VersionBar = ({ file, number }: { file: FileNode; number: number }) => {
  const { queries, commands } = useFiles();
  const navigate = useNavigate();
  const version = useQuery(queries.versions(file.id)).data?.find((each) => each.number === number);
  const restore = useFileMutation((wanted: number) => commands.restoreVersion(file.id, wanted));
  const toCurrent = () => navigate({ to: "/edit/$fileId", params: { fileId: file.id }, replace: true });
  const author = authorLabel(version?.author);

  return (
    <section
      aria-label={m.version_bar_label()}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border)] bg-[var(--muted)] px-3 py-2"
    >
      {/* Mindestens 14rem für den Text; schmaler rücken die Knöpfe in die nächste Zeile. */}
      <p className="m-0 min-w-0 flex-[1_1_14rem] text-sm">
        <span className="font-medium">
          {version
            ? m.version_bar_title({ number: String(number), date: formatDayTime(version.createdAt) })
            : m.versions_dialog_version({ number: String(number) })}
        </span>
        {author && <span className="text-[var(--muted-foreground)]"> · {author}</span>}
      </p>
      {restore.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {messageOf(restore.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {file.role !== "view" && number !== file.version && (
          <Button
            variant="primary"
            className={TOUCH_SIZE}
            disabled={restore.isPending}
            onClick={() => restore.mutate([number], { onSuccess: () => void toCurrent() })}
          >
            {m.version_bar_restore()}
          </Button>
        )}
        <Button className={TOUCH_SIZE} onClick={() => void toCurrent()}>
          {m.version_bar_current()}
        </Button>
      </div>
    </section>
  );
};
