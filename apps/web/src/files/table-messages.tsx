import type { FileNode } from "@schreibzeug/files-api";
import { type RefObject, useEffect, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { useNotice } from "../ui/use-notice";
import type { Notice, TableContext } from "./table-notice";

type Failure = { text: string; id: number };

/**
 * The messages of one table and where the focus goes when a row leaves it. A failure stays until
 * it is closed or the next action succeeds, and each one is a new alert (`id`), so the same text
 * twice is heard twice.
 */
export const useTableMessages = (
  shown: readonly FileNode[],
  body: RefObject<HTMLElement | null>,
  emptyNote: RefObject<HTMLElement | null>,
) => {
  const [notice, announce] = useNotice<Notice>();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [leaving, setLeaving] = useState<{ id: string; next: string | null } | null>(null);

  useEffect(() => {
    if (!leaving || shown.some((node) => node.id === leaving.id)) return;
    setLeaving(null);
    // Only the focus the removed row took with it; one the user put elsewhere meanwhile stays there.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost) return;
    // Es war der letzte Eintrag: weiter bei dem, was statt der Tabelle dasteht, nicht oben auf der Seite.
    if (!leaving.next) {
      emptyNote.current?.focus();
      return;
    }
    const row = body.current?.querySelector(`tr[data-id="${leaving.next}"]`);
    row?.querySelector<HTMLElement>("a, button")?.focus();
  }, [leaving, shown, body, emptyNote]);

  const context: TableContext = {
    announce: (next) => {
      if (next.look === "error") {
        setLeaving(null);
        setFailure((last) => ({ text: next.text, id: (last?.id ?? 0) + 1 }));
        return;
      }
      if (next.look === "shown") setFailure(null);
      announce(next);
    },
    succeeded: () => setFailure(null),
    leaving: (id) => {
      const index = shown.findIndex((node) => node.id === id);
      const next = shown[index + 1] ?? shown[index - 1];
      setLeaving({ id, next: next?.id ?? null });
    },
  };
  return { notice, failure, dismiss: () => setFailure(null), context };
};

/** The line above the table: always there, so a screen reader hears each change (WCAG 4.1.3). */
export const TableMessages = ({
  notice,
  failure,
  onDismiss,
}: {
  notice: Notice | null;
  failure: Failure | null;
  onDismiss: () => void;
}) => (
  <>
    <p
      role="status"
      data-testid="node-table-status"
      className={notice?.look === "shown" ? "m-0 text-sm text-[var(--muted-foreground)]" : "sr-only"}
    >
      {notice?.text ?? ""}
    </p>
    {failure && (
      <div
        key={failure.id}
        role="alert"
        className="flex items-start justify-between gap-3 rounded-md border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]"
      >
        <span className="min-w-0">{failure.text}</span>
        <Button variant="ghost" className={`shrink-0 ${TOUCH_SIZE}`} onClick={onDismiss}>
          {m.common_close()}
        </Button>
      </div>
    )}
  </>
);
