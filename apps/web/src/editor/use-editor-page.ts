import type { FileNode } from "@schreibzeug/files-api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { isApiFailure, isLost } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { useReportTitle } from "../embed/bridge";
import { useFileActions } from "./use-file-actions";

/** Länger hält die Frage nach dem Ordner niemanden im Editor fest. */
const FOLDER_LIMIT_MS = 2_000;

/**
 * What every editor page does around its editor: the tab's title, the "Datei" menu's actions,
 * going back, and storing a new file beside the open one.
 */
export const useEditorPage = ({
  name,
  node,
  parentId,
  owned,
  beforeRestore,
  onRestored,
}: {
  /** The name the file had when it was opened; the node's, once known, wins. */
  name: string;
  node: FileNode | undefined;
  parentId: string | null;
  owned: boolean;
  /** Vor dem Wiederherstellen einer Version (files/versions-dialog.tsx). */
  beforeRestore?: () => Promise<boolean>;
  onRestored: (stored?: FileNode) => void;
}) => {
  const { queries, commands, info } = useFiles();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Back to the folder the file is in; someone it was shared with on its own cannot open that
  // folder, so they go back to what was shared with them.
  const close = async () => {
    if (!parentId) return navigate({ to: owned ? "/" : "/shared" });
    // Ohne Antwort geht es trotzdem in den Ordner, er sagt es dann selbst; `always`: Ohne Netz wartete die
    // Abfrage sonst, bis es wieder da ist.
    const refusal = await Promise.race([
      queryClient.fetchQuery({ ...queries.folder(parentId), networkMode: "always" }).then(
        () => null,
        (error: Error) => (isLost(error) ? null : error),
      ),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), FOLDER_LIMIT_MS)),
    ]);
    // Die Sitzung ist vorbei, und die Anmeldung kommt von selbst (main.tsx).
    if (isApiFailure(refusal) && refusal.status === 401) return;
    // Auf diesem Computer teilt niemand etwas: Der Ordner sagt selbst, warum er nicht aufgeht.
    return refusal && info.mode !== "local"
      ? navigate({ to: "/shared" })
      : navigate({ to: "/folders/$folderId", params: { folderId: parentId } });
  };
  useReportTitle(node?.name ?? name);
  const { actions, onRename, dialogs } = useFileActions({
    node,
    onClose: () => void close(),
    beforeRestore,
    onRestored,
  });

  /** Stores a new file beside this one (in "Meine Dateien" when the folder is someone else's). */
  const createFile = async (fileName: string, bytes: Uint8Array, type: string) => {
    const created = await commands.upload(
      owned ? parentId : null,
      new File([bytes as BlobPart], fileName, { type }),
    );
    await refreshFiles(queryClient);
    return created;
  };

  return { close, actions, onRename, dialogs, createFile };
};
