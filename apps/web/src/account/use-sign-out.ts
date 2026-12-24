import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useAccount } from "./context";

/** Ends the session, drops what the last person had loaded and goes to the sign-in page. */
export const useSignOut = () => {
  const account = useAccount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await account.signOut();
    queryClient.clear();
    await navigate({ to: "/login" });
  };
};
