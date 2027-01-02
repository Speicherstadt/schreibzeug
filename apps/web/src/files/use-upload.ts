import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useRef, useState } from "react";
import { useUser } from "../account/context";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { isBehindDialog } from "../ui/return-focus";
import { useShown } from "../ui/use-shown";
import { keepMissed } from "./missed-failures";
import { shortName } from "./table-notice";
import { startUploads, useUploadsIn } from "./uploads";

/** `id`: Scheitert dieselbe Datei noch einmal, ist die Zeile neu, und ein Screenreader sagt sie wieder an. */
export type UploadFailure = { id: number; text: string };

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
  const running = useUploadsIn(userId, parentId);
  const failed = useRef(0);
  const [failures, setFailures] = useState<readonly UploadFailure[]>([]);
  const [dragging, setDragging] = useState(false);

  const report = (name: string, error: unknown) => {
    const reason = messageOf(error);
    if (!isShown.current) return keepMissed(userId, { look: "error", text: `${shortName(name)}: ${reason}` });
    failed.current += 1;
    const failure = { id: failed.current, text: `${name}: ${reason}` };
    setFailures((all) => [...all.filter(({ text }) => text !== failure.text), failure]);
  };

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    const finishOne = startUploads({ userId, folderId: parentId }, files.length);
    for (const file of files) {
      try {
        await commands.upload(parentId, file);
      } catch (error) {
        report(file.name, error);
      }
      finishOne();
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

  const dismiss = () => setFailures([]);

  return { upload, running, failures, dragging, dropZone, dismiss };
};
