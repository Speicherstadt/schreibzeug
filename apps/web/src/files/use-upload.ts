import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useState } from "react";
import { useUser } from "../account/context";
import { isApiFailure, messageOf, ownFailure } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { sending, wasLost } from "../api/lost";
import { m } from "../paraglide/messages";
import { isBehindDialog } from "../ui/return-focus";
import { keepMissed } from "./missed-failures";
import { shortName } from "./table-notice";
import { startUploads, useUploadsIn } from "./uploads";

/** Ob etwas vom Rechner gezogen wird, keine Zeile der Liste. */
export const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** `text`: eine ganze Meldung, wo offen ist, ob die Datei ankam; sonst steht `reason` in einer gemeinsamen. */
type Refusal = { text: string | null; reason: string; isSignedOut: boolean };

const refusedText = (refusals: readonly Refusal[]): string => {
  const refused = refusals.filter(({ text }) => text === null).map(({ reason }) => reason);
  return [
    refused.length > 0 && m.use_upload_failed({ list: refused.join(" ") }),
    ...refusals.map(({ text }) => text),
  ]
    .filter(Boolean)
    .join(" ");
};

/**
 * Liest den Anfang, bevor die Datei hinausgeht: Ein Ordner, den jemand hereinzog, oder eine Datei, die inzwischen weg
 * oder geändert ist, scheitert sonst wie eine verlorene Antwort und hieße „vielleicht schon angelegt“.
 */
const checkReadable = async (file: File): Promise<void> => {
  // Nicht `slice`: Von einer Datei, die weg ist, hält Chromium die Größe für 0 und liest ohne Fehler nichts.
  const reader = file.stream().getReader();
  try {
    await reader.read();
    await reader.cancel();
  } catch (error) {
    throw ownFailure(m.use_upload_unreadable(), error);
  }
};

/**
 * Uploads into a folder, one file after the other. Was scheiterte, steht am Ende in einer Meldung: über der Liste, die
 * dann offen ist, dieselbe oder eine andere, oder über der nächsten (missed-failures.ts). Also the drag-and-drop
 * handlers for the area that accepts files.
 */
export const useUpload = (parentId: string | null) => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const { id: userId } = useUser();
  const running = useUploadsIn(userId, parentId);
  const [dragging, setDragging] = useState(false);

  /** Woran es scheiterte; leer, wenn die Datei da ist oder die Person abgebrochen hat. */
  const send = async (file: File, signal: AbortSignal): Promise<Refusal | null> => {
    try {
      await checkReadable(file);
      await sending(() => commands.upload(parentId, file, signal));
      return null;
    } catch (error) {
      if (signal.aborted) return null;
      const name = shortName(file.name);
      return {
        text: wasLost(error) ? m.folder_page_create_unsure({ name }) : null,
        reason: `${name}: ${messageOf(error)}`,
        isSignedOut: isApiFailure(error) && error.status === 401,
      };
    }
  };

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    const { signal, finishOne, end } = startUploads(userId, parentId, files.length);
    const refusals: Refusal[] = [];
    try {
      for (const file of files) {
        if (signal.aborted) break;
        const refusal = await send(file, signal);
        if (refusal) refusals.push(refusal);
        finishOne();
      }
      const refreshed = refreshFiles(queryClient);
      // Dann führt die Liste zur Anmeldung und nähme eine Meldung mit, die schon dasteht. Sonst nicht darauf warten:
      // Ist der Server weg, versucht sie es sekundenlang.
      if (refusals.some(({ isSignedOut }) => isSignedOut)) await refreshed;
      if (refusals.length > 0 && !signal.aborted)
        keepMissed(userId, { look: "error", text: refusedText(refusals) });
    } finally {
      end();
    }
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

  return { upload, running, dragging, dropZone };
};
