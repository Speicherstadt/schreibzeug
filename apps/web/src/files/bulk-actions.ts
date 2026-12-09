import type { FileNode } from "@schreibzeug/files-api";
import { useQueryClient } from "@tanstack/react-query";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { eachOf, type Outcome } from "./selection";
import { useTableNotice } from "./table-notice";

type Count = (texts: { count: string }) => string;

/** "„Doppelt“: Der Name ist vergeben; „Neu“: …", for the alert that names what failed. */
const failureList = (failed: Outcome<FileNode>["failed"]): string =>
  failed.map(({ node, reason }) => m.selection_failure({ name: node.name, reason })).join("; ");

/**
 * The actions of the selection bar and of dragging: one request per node, so the server checks
 * the rights of each (files/access.ts), one after the other. What went through is said above the
 * table, what failed stays there as an alert naming each node and why; the rest is done.
 */
export const useBulkActions = () => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const { announce, succeeded } = useTableNotice();

  const report = (
    outcome: Outcome<FileNode>,
    done: { one: Count; other: Count } | null,
    failed: (texts: { list: string }) => string,
  ) => {
    const count = outcome.done.length;
    if (done && count > 0)
      announce({ look: "shown", text: (count === 1 ? done.one : done.other)({ count: String(count) }) });
    else if (count > 0) succeeded();
    if (outcome.failed.length > 0)
      announce({ look: "error", text: failed({ list: failureList(outcome.failed) }) });
  };

  const move = async (nodes: FileNode[], parentId: string | null) => {
    const outcome = await eachOf(nodes, (node) => commands.update(node.id, { parentId }));
    await refreshFiles(queryClient);
    report(outcome, { one: m.selection_moved_one, other: m.selection_moved_other }, m.selection_move_failed);
  };

  const trash = async (nodes: FileNode[]) => {
    const outcome = await eachOf(nodes, (node) => commands.trash(node.id));
    await refreshFiles(queryClient);
    report(
      outcome,
      { one: m.selection_trashed_one, other: m.selection_trashed_other },
      m.selection_trash_failed,
    );
  };

  /** Each file on its own, as the server has no archive of several (a ZIP is an issue of its own). */
  const download = async (nodes: FileNode[]) => {
    const files = nodes.filter((node) => node.kind === "file");
    const outcome = await eachOf(files, async (node) => {
      const bytes = await commands.content(node.id);
      downloadBytes(bytes, node.name, node.mime ?? "application/octet-stream");
    });
    const folders = nodes
      .filter((node) => node.kind === "folder")
      .map((node) => ({ node, reason: m.selection_folder_not_downloaded() }));
    report(
      { done: outcome.done, failed: [...outcome.failed, ...folders] },
      null,
      m.selection_download_failed,
    );
  };

  return { move, trash, download };
};
