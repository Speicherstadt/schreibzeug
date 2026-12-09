import type { FileNode } from "@schreibzeug/files-api";
import { useMutation } from "@tanstack/react-query";
import { Ellipsis, Share2 } from "lucide-react";
import { useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { ContextMenu } from "../ui/context-menu";
import { MenuButton, type MenuItem } from "../ui/menu";
import { MoveDialog } from "./move-dialog";
import { NameDialog } from "./name-dialog";
import { useRowMenu } from "./row-menu";
import { ShareDialog } from "./share-dialog";
import { useTableNotice } from "./table-notice";
import { VersionsDialog } from "./versions-dialog";

type ActionDialog = "rename" | "move" | "versions" | "share";

/** The dialogs a row's actions open, as far as the role allows. */
const NodeDialogs = ({
  node,
  dialog,
  server,
  onClose,
}: {
  node: FileNode;
  dialog: ActionDialog | null;
  server: boolean;
  onClose: () => void;
}) => {
  const { commands } = useFiles();
  const { succeeded } = useTableNotice();
  const rename = useFileMutation((name: string) => commands.update(node.id, { name }));
  const move = useFileMutation((parentId: string | null) => commands.update(node.id, { parentId }));
  const owner = node.role === "owner";
  const file = node.kind === "file";
  return (
    <>
      <NameDialog
        open={dialog === "rename"}
        title={m.common_rename()}
        label={m.node_actions_new_name()}
        initialName={node.name}
        confirm={m.common_rename()}
        onSubmit={(name) => rename.mutateAsync([name]).then(succeeded)}
        onClose={onClose}
      />
      {owner && (
        <MoveDialog
          nodes={[node]}
          open={dialog === "move"}
          onClose={onClose}
          onMove={(parentId) => move.mutateAsync([parentId]).then(succeeded)}
        />
      )}
      {owner && server && <ShareDialog node={node} open={dialog === "share"} onClose={onClose} />}
      {file && server && <VersionsDialog file={node} open={dialog === "versions"} onClose={onClose} />}
    </>
  );
};

/**
 * What one row offers, as far as the user's role allows: renaming needs "edit"; sharing, moving
 * and the trash are the owner's (as the server decides, files/access.ts). Versions are for everyone
 * who may look; restoring one needs "edit" (versions-dialog.tsx). Renaming also needs the folder the
 * node lies in (files/repository.ts updateNode), which a page of shares by others does not show.
 * Anyone who may look downloads and copies a file: the copy goes next to it, or into the user's
 * own files where they may not add (repository.ts copyFile).
 *
 * Sharing stays a button of its own; the rest waits in the menu "…", so a row fits a phone. The
 * same entries open at the pointer with a right click on the row, or Shift+F10 (row-menu.ts).
 */
export const NodeActions = ({ node, renamable = true }: { node: FileNode; renamable?: boolean }) => {
  const { commands, info } = useFiles();
  const { announce, leaving, succeeded } = useTableNotice();
  const failed = (message: (texts: { name: string; reason: string }) => string) => (error: unknown) =>
    announce({ look: "error", text: message({ name: node.name, reason: messageOf(error) }) });
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const close = () => setDialog(null);
  const trash = useFileMutation(() => commands.trash(node.id));
  const copy = useFileMutation(() => commands.copy(node.id));
  const menuAt = useRowMenu(node.id);
  // Through fetch, not a link: the demo answers in the page (demo/install.ts), only to fetch.
  const download = useMutation({ mutationFn: () => commands.content(node.id) });
  const owner = node.role === "owner";
  const editor = node.role !== "view";
  const file = node.kind === "file";
  // Files on this computer have no one to share with and no versions to go back to.
  const server = info.mode === "server";

  const item = (show: boolean, entry: MenuItem): MenuItem[] => (show ? [entry] : []);
  const groups: MenuItem[][] = [
    [
      ...item(file, {
        label: m.node_actions_download(),
        disabled: download.isPending,
        onSelect: () =>
          download.mutate(undefined, {
            onSuccess: (bytes) => {
              succeeded();
              downloadBytes(bytes, node.name, node.mime ?? "application/octet-stream");
            },
            onError: failed(m.node_actions_download_failed),
          }),
      }),
      ...item(file, {
        label: m.node_actions_copy(),
        disabled: copy.isPending,
        onSelect: () =>
          copy.mutate([], {
            onSuccess: (created) =>
              announce({
                look: "shown",
                // Where one may not add, the copy goes into the user's own files (repository.ts copyFile);
                // the top level is the same (null) for everyone, but next to the file only for its owner.
                text:
                  created.parentId === node.parentId && (node.parentId !== null || owner)
                    ? m.node_actions_copied({ name: created.name })
                    : m.node_actions_copied_into({ name: created.name, place: rootLabel(info) }),
              }),
            onError: failed(m.node_actions_copy_failed),
          }),
      }),
    ],
    [
      ...item(editor && renamable, { label: m.common_rename(), onSelect: () => setDialog("rename") }),
      ...item(owner, { label: m.node_actions_move(), onSelect: () => setDialog("move") }),
      ...item(file && server, { label: m.node_actions_versions(), onSelect: () => setDialog("versions") }),
    ],
    item(owner, {
      label: m.node_actions_trash(),
      danger: true,
      disabled: trash.isPending,
      onSelect: () => {
        // Before the request: once the list has refreshed, this row and its callbacks are gone.
        leaving(node.id);
        trash
          .mutateAsync([])
          .then(
            () => announce({ look: "shown", text: m.node_actions_trashed({ name: node.name }) }),
            failed(m.node_actions_trash_failed),
          );
      },
    }),
  ];
  const more = m.node_actions_more({ name: node.name });
  const hasMenu = groups.some((group) => group.length > 0);
  return (
    <>
      {owner && server && (
        <Button
          variant="ghost"
          className={TOUCH_SIZE}
          aria-label={m.node_actions_share({ name: node.name })}
          onClick={() => setDialog("share")}
        >
          <Share2 size={15} />
        </Button>
      )}
      {hasMenu && (
        <MenuButton label={more} variant="ghost" touch align="right" groups={groups}>
          <Ellipsis size={15} />
        </MenuButton>
      )}
      {hasMenu && menuAt && (
        <ContextMenu x={menuAt.x} y={menuAt.y} label={more} groups={groups} onClose={menuAt.close} />
      )}
      <NodeDialogs node={node} dialog={dialog} server={server} onClose={close} />
    </>
  );
};
