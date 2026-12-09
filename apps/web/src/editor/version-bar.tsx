import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useId, useRef } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { authorLabel } from "../files/version-view";
import { formatDayTime } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { useNotice } from "../ui/use-notice";

/**
 * Über einer älteren Version, die der Editor nur zeigt (`/edit/:id?version=n`): welche es ist, von
 * wann und von wem, und die Wege hinaus: sie wiederherstellen (wer bearbeiten darf, solange es sie
 * gibt) oder zurück zur aktuellen. Beim Öffnen bekommt die Leiste den Fokus, damit ein Screenreader
 * zuerst hört, dass hier eine alte Fassung schreibgeschützt offen ist.
 */
export const VersionBar = ({ file, number }: { file: FileNode; number: number }) => {
  const { queries, commands } = useFiles();
  const navigate = useNavigate();
  const region = useRef<HTMLElement>(null);
  const hint = useId();
  const version = useQuery(queries.versions(file.id)).data?.find((each) => each.number === number);
  const restore = useFileMutation((wanted: number) => commands.restoreVersion(file.id, wanted));
  const toCurrent = (restoredVersion?: number) =>
    navigate({
      to: "/edit/$fileId",
      params: { fileId: file.id },
      replace: true,
      ...(restoredVersion === undefined ? {} : { state: (prev) => ({ ...prev, restoredVersion }) }),
    });
  const author = authorLabel(version?.author);
  useFocusUntilUsed(region);

  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label={m.version_bar_label()}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border)] bg-[var(--muted)] px-3 py-2 focus:outline-none"
    >
      {/* Mindestens 14rem für den Text; schmaler rücken die Knöpfe in die nächste Zeile. */}
      <p className="m-0 min-w-0 flex-[1_1_14rem] text-sm">
        <span className="font-medium">
          {version
            ? m.version_bar_title({ number: String(number), date: formatDayTime(version.createdAt) })
            : m.version_bar_version({ number: String(number) })}
        </span>
        {author && <span className="text-[var(--muted-foreground)]"> · {author}</span>}
      </p>
      {restore.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {messageOf(restore.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {version && file.role !== "view" && number !== file.version && (
          <Button
            variant="primary"
            className={TOUCH_SIZE}
            aria-describedby={hint}
            disabled={restore.isPending}
            onClick={() => restore.mutate([number], { onSuccess: () => void toCurrent(number) })}
          >
            {m.version_bar_restore()}
            <span id={hint} className="sr-only">
              {m.version_bar_restore_hint()}
            </span>
          </Button>
        )}
        <Button className={TOUCH_SIZE} onClick={() => void toCurrent()}>
          {m.version_bar_current()}
        </Button>
      </div>
    </section>
  );
};

/**
 * Fokussiert das Element beim Öffnen. Die Engine nimmt sich den Fokus, sobald sie das Dokument
 * geöffnet hat (ihr Rahmen); bis die Person selbst klickt oder tippt, geht er zurück.
 */
const useFocusUntilUsed = (target: RefObject<HTMLElement | null>) =>
  useEffect(() => {
    target.current?.focus();
    const back = () => setTimeout(() => target.current?.focus());
    const used = () => {
      window.removeEventListener("blur", back);
      removeEventListener("pointerdown", used, true);
      removeEventListener("keydown", used, true);
    };
    window.addEventListener("blur", back);
    addEventListener("pointerdown", used, true);
    addEventListener("keydown", used, true);
    return used;
  }, [target]);

/**
 * Sagt nach „Wiederherstellen“ in der Leiste an, welche Version jetzt die neueste ist; die Leiste
 * selbst ist dann schon fort. Die Statuszeile steht immer da, damit Screenreader die Ansage hören.
 */
export const RestoredNotice = () => {
  const restored = useLocation({ select: (location) => location.state.restoredVersion });
  const [notice, notify] = useNotice();
  useEffect(() => {
    if (restored !== undefined) notify(m.version_bar_restored({ number: String(restored) }));
  }, [restored, notify]);
  return (
    <p
      role="status"
      className={
        notice
          ? "fixed bottom-4 left-1/2 z-50 m-0 -translate-x-1/2 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow"
          : "sr-only"
      }
    >
      {notice}
    </p>
  );
};
