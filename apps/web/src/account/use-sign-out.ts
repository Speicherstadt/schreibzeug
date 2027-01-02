import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { rememberPerson } from "../lib/last-person";
import { textDrafts } from "../lib/text-drafts";
import { useAccount } from "./context";

/** Ends the session, drops what the last person had loaded and goes to the sign-in page. */
export const useSignOut = () => {
  const account = useAccount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await account.signOut();
    textDrafts.forget();
    rememberPerson(null);
    queryClient.getQueryCache().clear();
    await navigate({ to: "/login" });
    // Erst wenn die Seite weg ist: Löscht jemand sein eigenes Konto, zeigt sie, dass es noch läuft
    // (settings/delete-account-dialog.tsx), zeichnete sonst neu und lüde ohne Sitzung.
    queryClient.getMutationCache().clear();
  };
};
