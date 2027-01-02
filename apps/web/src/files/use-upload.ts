import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useState } from "react";
import { useUser } from "../account/context";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { m } from "../paraglide/messages";
import { isBehindDialog } from "../ui/return-focus";
import { useShown } from "../ui/use-shown";
import { keepMissed } from "./missed-failures";
import { shortName } from "./table-notice";
import { dropUploadFailures, keepUploadFailure, startUploads, useUploadsIn } from "./uploads";

/** Ob etwas vom Rechner gezogen wird, keine Zeile der Liste. */
export const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/**
 * Uploads into a folder, one file after the other, and collects what failed with the server's
 * reason, until they are dismissed. Was erst scheitert, wenn der Ordner verlassen ist, meldet die nächste Liste
 * (missed-failures.ts). Also the drag-and-drop handlers for the area that accepts files.
 */
export const useUpload = (parentId: string | null) => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const { id: userId } = useUser();
  const isShown = useShown();
  const target = { userId, folderId: parentId };
  const { running, failures } = useUploadsIn(userId, parentId);
  const [dragging, setDragging] = useState(false);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    const finishOne = startUploads(target, files.length);
    for (const file of files) {
      const reason = await commands.upload(parentId, file).then(() => null, messageOf);
      if (reason === null) dropUploadFailures(target, file.name);
      else if (isShown.current) keepUploadFailure(target, file.name, reason);
      else
        keepMissed(userId, {
          look: "error",
          text: m.use_upload_failed({ name: shortName(file.name), reason }),
        });
      finishOne(reason !== null);
    }
    await refreshFiles(queryClient);
  };

  // Über einem Dialog kommt nichts an: Seine Ereignisse steigen in React bis hierher auf. Der Browser
  // darf die Datei trotzdem nicht selbst öffnen, sonst wäre die Seite weg.
  const dropZone = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (isBehindDialog()) event.dataTransfer.dropEffect = "none";
      else setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      if (!isBehindDialog()) void upload([...event.dataTransfer.files]);
    },
  };

  const dismiss = () => dropUploadFailures(target);

  return { upload, running, failures, dragging, dropZone, dismiss };
};
