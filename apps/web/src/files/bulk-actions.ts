import type { FileNode } from "@schreibzeug/files-api";
import { useQueryClient } from "@tanstack/react-query";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { sending, wasLost } from "../api/lost";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { isBehindDialog } from "../ui/return-focus";
import { runAlone } from "./running";
import { byReason, eachOf, type Failed } from "./selection";
import { isGone, shortName, type TableContext } from "./table-notice";

type Nodes = readonly FileNode[];
/** Ein Ordner als Ziel; `id` leer: ganz oben. */
export type Target = { id: string | null; name: string };

const quoted = (names: readonly string[]): string =>
  names.map((name) => m.selection_name({ name: shortName(name) })).join(", ");

/** „„a“, „b“: Kein Zugriff. „c“: Der Name ist vergeben.“ */
const reasonsOf = (failed: readonly { name: string; reason: string }[]): string =>
  byReason(failed)
    .map(({ names, reason }) => `${quoted(names)}: ${reason}`)
    .join(" ");

const named = ({ node, error }: Failed<FileNode>) => ({ name: node.name, reason: messageOf(error) });

type Texts = {
  done: (nodes: Nodes) => string;
  failed: (texts: { list: string }) => string;
  unsure: (texts: { names: string }) => string;
};

/**
 * Was mit der Auswahl und beim Ziehen geschieht. Über der Liste (`table`) steht danach, was gelang, und als Fehler jeder
 * Eintrag, bei dem es scheiterte, mit dem Grund des Servers; ging nur die Antwort verloren, steht dort „vielleicht“.
 * Läuft mit einem der Einträge schon etwas, geschieht nichts (running.ts).
 */
export const useBulkActions = () => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();

  /** Sagt an, dass es dauern kann; was daraus wurde, kommt am Ende in einer Meldung. */
  const announceStart = (table: TableContext, { length }: Nodes) => {
    // Hinter einem Dialog käme sie erst mit dem Ergebnis; er zeigt selbst, dass etwas läuft.
    if (length > 1 && !isBehindDialog())
      table.announce({ look: "said", text: m.selection_running({ count: String(length) }) });
  };

  /** Für Aktionen, nach denen die Zeilen gehen: Der Fokus geht dann mit der neuen Liste weiter (table-messages.tsx). */
  const removing = async (
    table: TableContext,
    nodes: Nodes,
    action: (node: FileNode) => Promise<unknown>,
    texts: Texts,
    onStep: (done: number) => void,
  ) => {
    announceStart(table, nodes);
    const { done, failed } = await eachOf(nodes, (node) => sending(() => action(node)), onStep);
    const lost = failed.filter(({ error }) => wasLost(error));
    const refused = failed.filter(({ error }) => !wasLost(error));
    const gone = refused.filter(({ error }) => isGone(error));
    for (const { id } of [...done, ...[...lost, ...gone].map(({ node }) => node)]) table.leaving(id);
    void refreshFiles(queryClient);
    if (done.length > 0) table.announce({ look: "shown", text: texts.done(done) });
    if (failed.length === 0) return;
    const text = [
      refused.length > 0 && texts.failed({ list: reasonsOf(refused.map(named)) }),
      lost.length > 0 && texts.unsure({ names: quoted(lost.map(({ node }) => node.name)) }),
    ];
    const stays = refused.find(({ error }) => !isGone(error))?.node.id;
    const about = lost[0]?.node.id;
    table.announce({
      look: "error",
      text: text.filter(Boolean).join(" "),
      ...(stays ? { stays } : about ? { about } : {}),
    });
  };

  return {
    move: (table: TableContext, nodes: Nodes, { id: parentId, name: place }: Target) =>
      runAlone(nodes, (onStep) =>
        removing(
          table,
          nodes,
          (node) => commands.update(node.id, { parentId }),
          {
            done: ([first, ...rest]) =>
              first && rest.length === 0
                ? m.move_dialog_moved({ name: shortName(first.name), place: shortName(place) })
                : m.selection_moved({ count: String(rest.length + 1), place: shortName(place) }),
            failed: m.selection_move_failed,
            unsure: m.selection_move_unsure,
          },
          onStep,
        ),
      ),
    trash: (table: TableContext, nodes: Nodes) =>
      runAlone(nodes, (onStep) =>
        removing(
          table,
          nodes,
          (node) => commands.trash(node.id),
          {
            done: ([first, ...rest]) =>
              first && rest.length === 0
                ? m.node_actions_trashed({ name: shortName(first.name) })
                : m.selection_trashed({ count: String(rest.length + 1) }),
            failed: m.selection_trash_failed,
            unsure: m.selection_trash_unsure,
          },
          onStep,
        ),
      ),
    /** Jede Datei einzeln: Ein Archiv aus mehreren gibt es nicht, Ordner bleiben aus und stehen in der Meldung. */
    download: (table: TableContext, nodes: Nodes) =>
      runAlone(nodes, async (onStep) => {
        announceStart(table, nodes);
        const { done, failed } = await eachOf(
          nodes.filter(({ kind }) => kind === "file"),
          async ({ id, name, mime }) =>
            downloadBytes(await commands.content(id), name, mime ?? "application/octet-stream"),
          onStep,
        );
        const folders = nodes
          .filter(({ kind }) => kind === "folder")
          .map(({ name }) => ({ name, reason: m.selection_folder_not_downloaded() }));
        const left = [...failed.map(named), ...folders];
        const count = done.length;
        const downloaded = count === 1 ? m.selection_downloaded_one : m.selection_downloaded_other;
        if (count > 0) table.announce({ look: "shown", text: downloaded({ count: String(count) }) });
        if (left.length > 0)
          table.announce({ look: "error", text: m.selection_download_failed({ list: reasonsOf(left) }) });
      }),
  };
};
