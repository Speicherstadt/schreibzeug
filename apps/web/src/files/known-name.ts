import type { FileNode, FolderListing } from "@schreibzeug/files-api";
import type { QueryClient } from "@tanstack/react-query";
import { fileKeys } from "../api/files";

type List = FolderListing | FileNode[];

/** Die Listen, aus denen man einen Ordner öffnet: jeder Ordner mit seinem Pfad, die Freigaben, jede Suche. */
const LISTS = [fileKeys.folder(null).slice(0, 2), fileKeys.shared, fileKeys.search("").slice(0, 2)];

const nodesIn = (list: List): FileNode[] =>
  Array.isArray(list) ? list : [...(list.folder ? [list.folder] : []), ...list.path, ...list.children];

/**
 * Wie ein Ordner heißt, bevor er geladen ist: aus der neuesten Liste, die ihn schon zeigt. So steht sein Name
 * sofort da, statt erst nach der Antwort des Servers zu wechseln.
 */
export const knownFolderName = (client: QueryClient, folderId: string): string | undefined =>
  LISTS.flatMap((queryKey) => client.getQueryCache().findAll({ queryKey }))
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .flatMap(({ state }) => (state.data ? nodesIn(state.data as List) : []))
    .find(({ id }) => id === folderId)?.name;
