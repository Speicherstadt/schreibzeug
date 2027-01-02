// Zuerst: bevor ein Modul ein Schema baut (zod-jitless.ts).
import "./zod-jitless";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHashHistory, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AccountProvider } from "./account/context";
import { createAccount } from "./api/account";
import { createApiClient, isApiFailure } from "./api/client";
import { createFiles, FilesProvider, fetchServerInfo } from "./api/context";
import { inDesktopApp } from "./desktop";
import { EmbedProvider } from "./embed/bridge";
import { createEmbed } from "./embed/embed";
import { belongsInstalled, makeInstallable } from "./installable";
import { getLocale } from "./paraglide/runtime";
import { createAppRouter } from "./router";
import { DocumentFocusProvider } from "./ui/return-focus";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

// The demo answers /api in the page (src/demo), before the first request. Written out, not as a
// shared constant: Vite replaces it, so other builds leave the demo out entirely.
const demo = import.meta.env.MODE === "demo" ? await import("./demo/install") : null;

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");
// The page in the language of its texts (index.html says German), for screen readers and hyphenation.
document.documentElement.lang = getLocale();

// The web app talks to the server it was loaded from; the desktop app will pass a configured one.
const origin = window.location.origin;
const account = createAccount(origin);
const info = await fetchServerInfo(origin);
const files = createFiles(createApiClient(origin), origin, info, demo ? { mediaUrl: demo.mediaUrl } : {});
const embed = createEmbed(info.mode === "server" ? info.embedOrigin : undefined);
const oidc = info.mode === "server" && Boolean(info.oidc);
if (belongsInstalled({ info, embedded: embed.embedded, desktop: inDesktopApp() })) makeInstallable(document);

/**
 * A request the server refused for want of a session: the session ended, so sign in again. A page asks
 * for several things at once: once the first answer opened the sign-in, the others change nothing, or
 * the sign-in itself would be where it leads back to (#355).
 */
const onRequestError = (error: unknown) => {
  if (!isApiFailure(error) || error.status !== 401 || router.state.location.pathname === "/login") return;
  queryClient.setQueryData(account.session.queryKey, null);
  void router.navigate({ to: "/login", search: { redirect: router.state.location.href } });
};
/**
 * Ging eine Seite ohne Antwort auf, wer angemeldet ist (router.tsx `whoIsSignedIn`), fragt sie neu, sobald der Server
 * wieder etwas beantwortet: Sonst stünden die Dateien der einen Person unter dem Namen der anderen. Im Editor erst beim
 * Verlassen: Eine andere Person darin baute die Engine unter dem offenen Dokument neu auf (use-engine-editor.ts).
 */
const onAnswer = () => {
  if (router.state.location.pathname.startsWith("/edit/")) return;
  const asked = queryClient.getQueryState(account.session.queryKey);
  if (asked?.status === "error" && asked.data) void router.invalidate();
};
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Auf diesem Computer und in der Demo antwortet die App auch ohne Netz: Die Listen warten nicht darauf.
      networkMode: info.mode === "local" ? "always" : "online",
    },
    // Ohne Netz scheitert jede Änderung gleich: Sonst wartete sie ohne ein Wort und ginge von selbst hinaus, sobald
    // das Netz wieder da ist, auch nach „Abbrechen“ (TanStack Query, Network Mode).
    mutations: { networkMode: "always" },
  },
  queryCache: new QueryCache({ onError: onRequestError, onSuccess: onAnswer }),
  mutationCache: new MutationCache({
    // Abbrechen lässt sich eine Änderung nicht. Das Abmelden und das Anmelden nehmen die alten aus dem
    // Zwischenspeicher: Fehlt sie dort, gilt ihr 401 der vorigen Sitzung (#507).
    onError: (error, _variables, _result, mutation) => {
      const known = queryClient.getMutationCache().getAll();
      if (known.some(({ mutationId }) => mutationId === mutation.mutationId)) onRequestError(error);
    },
  }),
});
// `onError` of a query comes only after its last retry, seven seconds later: the first refusal is enough.
// The retries stay as they are: a default `retry` would also repeat what `fetchQuery` asks for once
// (query-core queryClient.ts fetchQuery). The editor waits for the last one: a sign-in in another
// tab lets a retry succeed, and the person stays where they are.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== "updated" || event.action.type !== "failed") return;
  if (!router.state.location.pathname.startsWith("/edit/")) onRequestError(event.action.error);
});
const router = createAppRouter(
  { queryClient, account, embed, oidc },
  // The demo is static files under a path of GitHub Pages: the route lives after the "#".
  import.meta.env.MODE === "demo" ? createHashHistory() : undefined,
);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AccountProvider account={account}>
        <FilesProvider files={files}>
          <EmbedProvider embed={embed}>
            <DocumentFocusProvider>
              <RouterProvider router={router} />
            </DocumentFocusProvider>
          </EmbedProvider>
        </FilesProvider>
      </AccountProvider>
    </QueryClientProvider>
  </StrictMode>,
);
