import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { NodeTable } from "./node-table";
import { PageHeader, PageMessage } from "./page";
import { type TableContext, useTableNotice } from "./table-notice";

const RestoreButton = ({ node }: { node: FileNode }) => {
  const { commands } = useFiles();
  const restore = useFileMutation(() => commands.restore(node.id));
  return (
    <span className="flex items-center gap-2">
      {restore.isError && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {messageOf(restore.error)}
        </span>
      )}
      <Button
        variant="ghost"
        className={TOUCH_SIZE}
        aria-label={m.trash_page_restore({ name: node.name })}
        disabled={restore.isPending}
        onClick={() => restore.mutate([])}
      >
        <RotateCcw size={15} />
      </Button>
    </span>
  );
};

/** Wonach der Dialog fragt: ein Eintrag, mit der Tabelle, der seine Zeile meldet, oder alles. */
type Asked = { node: FileNode; table: TableContext } | "all";

const DeleteButton = ({ node, onAsk }: { node: FileNode; onAsk: (asked: Asked) => void }) => {
  const table = useTableNotice();
  return (
    <Button
      variant="ghost"
      className={TOUCH_SIZE}
      aria-label={m.trash_page_delete({ name: node.name })}
      onClick={() => onAsk({ node, table })}
    >
      <Trash2 size={15} />
    </Button>
  );
};

const textsOf = (asked: Asked) =>
  asked === "all"
    ? { title: m.trash_page_clear_title(), text: m.trash_page_clear_text(), confirm: m.trash_page_clear() }
    : {
        title: m.trash_page_delete_title({ name: asked.node.name }),
        text:
          asked.node.kind === "folder" ? m.trash_page_delete_folder_text() : m.trash_page_delete_file_text(),
        confirm: m.trash_page_delete_confirm(),
      };

/** Fragt vor dem endgültigen Löschen; der Fokus beginnt auf „Abbrechen“. */
const ConfirmDialog = ({
  asked,
  onCancel,
  onConfirm,
}: {
  asked: Asked | null;
  onCancel: () => void;
  onConfirm: (asked: Asked) => void;
}) => {
  const texts = asked && textsOf(asked);
  return (
    <Dialog open={asked !== null} title={texts?.title ?? ""} onClose={onCancel}>
      {asked && texts && (
        <>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{texts.text}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className={TOUCH_SIZE} onClick={onCancel}>
              {m.common_cancel()}
            </Button>
            <Button variant="primary" className={TOUCH_SIZE} onClick={() => onConfirm(asked)}>
              {texts.confirm}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
};

/** What was moved to the trash, newest first, the way back, and deleting it for good. */
export const TrashPage = () => {
  const { queries, commands } = useFiles();
  const trash = useQuery(queries.trash());
  const [asked, setAsked] = useState<Asked | null>(null);
  const section = useRef<HTMLElement>(null);
  const deleteOne = useFileMutation(commands.deleteForGood);
  const clear = useFileMutation(commands.emptyTrash);

  const confirm = (wanted: Asked) => {
    setAsked(null);
    if (wanted === "all") {
      // Der Knopf ist solange gesperrt und geht mit der Liste: Der Fokus bleibt auf der Seite, nicht im
      // Nichts, auch wenn es scheitert.
      clear.mutate([], { onSettled: () => section.current?.focus() });
      return;
    }
    const { node, table } = wanted;
    // Before the request: once the list has refreshed, this row is gone.
    table.leaving(node.id);
    deleteOne.mutateAsync([node.id]).then(
      () => table.announce({ look: "shown", text: m.trash_page_deleted({ name: node.name }) }),
      (error) =>
        table.announce({
          look: "error",
          text: m.trash_page_delete_failed({ name: node.name, reason: messageOf(error) }),
        }),
    );
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      className="flex flex-col gap-4 outline-none"
      aria-label={m.trash_page_title()}
    >
      <PageHeader title={m.trash_page_title()}>
        {trash.data && trash.data.length > 0 && (
          <Button className={TOUCH_SIZE} disabled={clear.isPending} onClick={() => setAsked("all")}>
            <Trash2 size={15} />
            {m.trash_page_clear()}
          </Button>
        )}
      </PageHeader>
      <p role="status" className="sr-only">
        {clear.isSuccess ? m.trash_page_cleared() : ""}
      </p>
      {clear.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {messageOf(clear.error)}
        </p>
      )}
      {trash.isPending && <PageMessage>{m.trash_page_loading()}</PageMessage>}
      {trash.isError && <PageMessage tone="error">{messageOf(trash.error)}</PageMessage>}
      {trash.data && (
        <NodeTable
          nodes={trash.data}
          openable={false}
          actions={(node) => (
            <>
              <RestoreButton node={node} />
              <DeleteButton node={node} onAsk={setAsked} />
            </>
          )}
          empty={m.trash_page_empty()}
          list="trash"
        />
      )}
      <ConfirmDialog asked={asked} onCancel={() => setAsked(null)} onConfirm={confirm} />
    </section>
  );
};
