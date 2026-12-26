import type { FileNode, FolderListing } from "@schreibzeug/files-api";
import type { QueryClient } from "@tanstack/react-query";
import { fileKeys } from "../api/files";

type List = FolderListing | FileNode[];

/** Die Listen, aus denen man einen Ordner öffnet: jeder Ordner mit seinem Pfad, die Freigaben, jede Suche. */
const LISTS = [fileKeys.folders, fileKeys.shared, fileKeys.searches];

const nodesIn = (list: List): FileNode[] =>
  Array.isArray(list) ? list : [...(list.folder ? [list.folder] : []), ...list.path, ...list.children];

/**
 * Wie ein Ordner heißt: aus der neuesten Liste, die ihn zeigt, auch bevor er selbst geladen ist. So steht sein
 * Name sofort da, statt erst nach der Antwort des Servers zu wechseln.
 */
export const knownFolderName = (client: QueryClient, folderId: string): string | undefined =>
  LISTS.flatMap((queryKey) => client.getQueryCache().findAll({ queryKey }))
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .flatMap(({ state }) => (state.data ? nodesIn(state.data as List) : []))
    .find(({ id }) => id === folderId)?.name;
