import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createAccount } from "../api/account";
import { textDrafts } from "../lib/text-drafts";
import { AccountProvider } from "./context";
import { useSignOut } from "./use-sign-out";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signOut: { run: () => Promise<void> } = { run: async () => {} };

const Shell = () => {
  signOut.run = useSignOut();
  return null;
};

it("lässt nach dem Abmelden keinen ungespeicherten Text für die nächste Person im Browser", async () => {
  const rootRoute = createRootRoute();
  const home = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Shell });
  const login = createRoute({ getParentRoute: () => rootRoute, path: "/login" });
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const router = createRouter({ routeTree: rootRoute.addChildren([home, login]), history });
  const account = { ...createAccount("http://app.test"), signOut: async () => {} };
  const root = createRoot(document.createElement("div"));
  await act(async () => router.load());
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AccountProvider account={account}>
          <RouterProvider router={router} />
        </AccountProvider>
      </QueryClientProvider>,
    ),
  );
  // Annas Datei war nach der neuen Anmeldung nicht mehr zu bearbeiten: Ihr Text wartet noch.
  textDrafts.keep({
    text: "nur für Anna",
    form: { encoding: "utf-8", bom: false, lineEnding: "lf" } as never,
    bases: ["alt"],
    userId: "anna",
    fileId: "notiz",
    name: "Notiz.txt",
  });
  await act(async () => signOut.run());
  expect(router.state.location.pathname).toBe("/login");
  // Die nächste Person geht über Kontext und bricht dort ab.
  await new Promise<void>((go) => void textDrafts.across(async () => go));
  expect(JSON.stringify({ ...sessionStorage })).not.toContain("nur für Anna");
  expect(textDrafts.isWaiting()).toBe(false);
  await act(async () => root.unmount());
});
