import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { wasLost } from "../api/lost";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { type Confirmation, ConfirmDialog } from "../ui/confirm-dialog";
import { NodeTable } from "./node-table";
import { PageHeader, PageMessage } from "./page";
import { useListStatus } from "./page-status";
import { rowFailure, type TableContext, useTableNotice } from "./table-notice";

const RestoreButton = ({ node }: { node: FileNode }) => {
  const { commands } = useFiles();
  const table = useTableNotice();
  const restore = useFileMutation(() => commands.restore(node.id));
  const start = () => {
    if (restore.isPending) return;
    // Vor der Anfrage: Ist die Liste neu geladen, gibt es diese Zeile nicht mehr.
    table.leaving(node.id);
    restore.mutateAsync([]).then(
      () => table.announce({ look: "shown", text: m.trash_page_restored({ name: node.name }) }),
      (error) =>
        table.announce(rowFailure(error, node, m.trash_page_restore_failed, m.trash_page_restore_unsure)),
    );
  };
  return (
    <Button
      variant="ghost"
      className={`${TOUCH_SIZE} aria-disabled:opacity-40`}
      aria-label={m.trash_page_restore({ name: node.name })}
      // Nicht `disabled`: Das nähme dem Knopf den Fokus, der nach einem Fehler hier bleiben soll.
      aria-disabled={restore.isPending || undefined}
      onClick={start}
      // Gehalten löste die Taste nach jedem Erfolg die nächste Zeile aus, denn dorthin geht der Fokus.
      onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}
    >
      <RotateCcw size={15} />
    </Button>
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

const confirmationOf = (asked: Asked): Confirmation =>
  asked === "all"
    ? { title: m.trash_page_clear_title(), text: m.trash_page_clear_text(), confirm: m.trash_page_clear() }
    : {
        title: m.trash_page_delete_title({ name: asked.node.name }),
        text:
          asked.node.kind === "folder" ? m.trash_page_delete_folder_text() : m.trash_page_delete_file_text(),
        confirm: m.trash_page_delete_confirm(),
      };

/** What was moved to the trash, newest first, the way back, and deleting it for good. */
export const TrashPage = () => {
  const { queries, commands } = useFiles();
  const trash = useQuery(queries.trash());
  useListStatus(trash, { loading: m.trash_page_loading(), empty: m.trash_page_empty() });
  const [asked, setAsked] = useState<Asked | null>(null);
  const messages = useRef<TableContext>(null);
  const section = useRef<HTMLElement>(null);
  const deleteOne = useFileMutation(commands.deleteForGood);
  const clear = useFileMutation(commands.emptyTrash);

  const confirm = (wanted: Asked) => {
    setAsked(null);
    if (wanted === "all") {
      const table = messages.current;
      clear.mutate([], {
        onSuccess: () => {
          table?.succeeded();
          table?.announce({ look: "said", text: m.trash_page_cleared() });
        },
        onError: (error) =>
          table?.announce({
            look: "error",
            back: section,
            text: wasLost(error)
              ? m.trash_page_clear_unsure()
              : m.trash_page_clear_failed({ reason: messageOf(error) }),
          }),
        // Der Knopf ist solange gesperrt und geht mit der Liste: Der Fokus bleibt auf der Seite, nicht im
        // Nichts, auch wenn es scheitert.
        onSettled: () => section.current?.focus(),
      });
      return;
    }
    const { node, table } = wanted;
    // Vor der Anfrage: Ist die Liste neu geladen, gibt es diese Zeile nicht mehr.
    table.leaving(node.id);
    deleteOne.mutateAsync([node.id]).then(
      () => table.announce({ look: "shown", text: m.trash_page_deleted({ name: node.name }) }),
      (error) =>
        table.announce(rowFailure(error, node, m.trash_page_delete_failed, m.trash_page_delete_unsure)),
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
      {trash.isPending && <PageMessage>{m.trash_page_loading()}</PageMessage>}
      {trash.isError && <PageMessage tone="error">{messageOf(trash.error)}</PageMessage>}
      {trash.data && (
        <NodeTable
          nodes={trash.data}
          messages={messages}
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
      <ConfirmDialog
        asked={asked && confirmationOf(asked)}
        onCancel={() => setAsked(null)}
        onConfirm={() => asked && confirm(asked)}
      />
    </section>
  );
};
