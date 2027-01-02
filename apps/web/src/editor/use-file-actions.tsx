import type { BlankFormat, FileNode } from "@schreibzeug/files-api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { sending, wasLost } from "../api/lost";
import { NameDialog } from "../files/name-dialog";
import { NEW_FILES } from "../files/new-files";
import { ShareDialog } from "../files/share-dialog";
import { shortName } from "../files/table-notice";
import { VersionsDialog } from "../files/versions-dialog";
import { m } from "../paraglide/messages";
import { useNotice } from "../ui/use-notice";
import type { FileActions } from "./file-menu";

/** Opens a file in a new tab, so the open document stays where it is. */
const openInNewTab = (id: string) => window.open(`/edit/${id}`, "_blank", "noopener");

/**
 * Where a new file or a copy opens. In the demo its files live in this tab only (src/demo), and the
 * route lives after the "#" under the path it is served at: so the file opens here.
 */
const useOpenCreated = () => {
  const navigate = useNavigate();
  return import.meta.env.MODE === "demo"
    ? (id: string) => void navigate({ to: "/edit/$fileId", params: { fileId: id } })
    : openInNewTab;
};

type Dialog = "versions" | "share" | BlankFormat | null;

export type FileActionsHandle = {
  actions: FileActions;
  onRename: ((name: string) => Promise<unknown>) | undefined;
  /** The dialogs the actions open; render them once on the page. */
  dialogs: ReactNode;
};

/** Was hier auf dem Server etwas ändert: neue Datei, Kopie und Name. */
const useSending = (node: FileNode | undefined, sayFailure: (text: string | null) => void) => {
  const { commands, info } = useFiles();
  const queryClient = useQueryClient();
  const openCreated = useOpenCreated();

  const send = async (run: () => Promise<FileNode>): Promise<FileNode> => {
    try {
      const changed = await sending(run);
      await refreshFiles(queryClient);
      return changed;
    } catch (error) {
      // Vielleicht hat es gewirkt: Dann zeigt es die Dateiliste, und der Name rückt nach (file-title.tsx).
      if (wasLost(error)) void refreshFiles(queryClient);
      throw error;
    }
  };

  const createNew = async (format: BlankFormat, name: string) => {
    const parentId = node && node.role !== "view" ? node.parentId : null;
    const create = (into: string | null) => send(() => commands.createBlank(into, name, format));
    const created = await create(parentId).catch((error: unknown) => {
      // The folder may be one the user cannot add to (a file shared on its own): use their own files.
      // On this computer nothing is shared: there the refusal is about the folder itself, and the person should know.
      const elsewhere = parentId !== null && info.mode === "server";
      if (elsewhere && isApiFailure(error) && (error.status === 403 || error.status === 404))
        return create(null);
      throw error;
    });
    openCreated(created.id);
  };

  const copy = () => {
    if (!node) return;
    // Leeren, damit derselbe Fehler beim nächsten Mal eine neue Meldung ist und angesagt wird.
    sayFailure(null);
    void send(() => commands.copy(node.id)).then(
      (made) => openCreated(made.id),
      (error: unknown) =>
        sayFailure(
          wasLost(error)
            ? m.node_actions_copy_unsure({ name: shortName(node.name) })
            : m.node_actions_copy_failed({ name: shortName(node.name), reason: messageOf(error) }),
        ),
    );
  };

  const onRename =
    node && node.role !== "view"
      ? (name: string) => send(() => commands.update(node.id, { name }))
      : undefined;

  return { createNew, copy, onRename };
};

/**
 * What the "Datei" menu does on the server, as far as the user's role allows: renaming needs
 * "edit", sharing is the owner's. A new file goes next to this one when the user may add there,
 * otherwise into their own files.
 */
export const useFileActions = ({
  node,
  onClose,
  beforeRestore,
  onRestored,
}: {
  node: FileNode | undefined;
  onClose: () => void;
  beforeRestore?: (() => Promise<boolean>) | undefined;
  onRestored: (stored?: FileNode) => void;
}): FileActionsHandle => {
  const { info } = useFiles();
  // Files on this computer have no one to share with and no versions to go back to.
  const server = info.mode === "server";
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  // Länger als ein Hinweis: Man wartet auf den neuen Tab oder schreibt schon weiter.
  const [failure, sayFailure] = useNotice(15_000);

  const { createNew, copy, onRename } = useSending(node, sayFailure);

  const actions: FileActions = {
    onNew: (format) => setDialog(format),
    onCopy: copy,
    failure,
    onShare: server && node?.role === "owner" ? () => setDialog("share") : undefined,
    onShowVersions: server && node ? () => setDialog("versions") : undefined,
    // As after a restored version: the newest state, in a session of its own.
    onReopen: () => onRestored(),
    onClose,
  };

  const dialogs = (
    <>
      {(Object.keys(NEW_FILES) as BlankFormat[]).map((format) => (
        <NameDialog
          key={format}
          open={dialog === format}
          title={NEW_FILES[format].title}
          label={NEW_FILES[format].label}
          initialName={NEW_FILES[format].name}
          confirm={m.use_file_actions_create_open()}
          onSubmit={(name) => createNew(format, name)}
          onClose={close}
        />
      ))}
      {server && node && (
        <VersionsDialog
          file={node}
          open={dialog === "versions"}
          onClose={close}
          beforeRestore={beforeRestore}
          onRestored={onRestored}
        />
      )}
      {server && node?.role === "owner" && (
        <ShareDialog node={node} open={dialog === "share"} onClose={close} />
      )}
    </>
  );

  return { actions, onRename, dialogs };
};
