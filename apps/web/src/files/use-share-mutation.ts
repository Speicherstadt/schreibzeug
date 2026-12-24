import type { Share } from "@schreibzeug/files-api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { fileKeys } from "../api/files";

/** The writes answer with the new list, which replaces the cached one. */
export const useShareMutation = <A extends unknown[]>(id: string, run: (...args: A) => Promise<Share[]>) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => run(...args),
    // Als `context` der Mutation: ob beim Senden Netz da war, die Anfrage also hinausgegangen sein kann.
    onMutate: () => navigator.onLine,
    onSuccess: (list) => {
      queryClient.setQueryData(fileKeys.shares(id), list);
      void queryClient.invalidateQueries({ queryKey: fileKeys.all });
    },
    // Ging nur die Antwort verloren, hat der Server es trotzdem getan: Die Liste zeigt, was gilt.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: fileKeys.shares(id) });
    },
  });
};
