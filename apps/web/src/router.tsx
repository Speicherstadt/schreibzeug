import { forgetCopiedImages } from "@schreibzeug/editor-core";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  type RouterHistory,
  redirect,
  useLocation,
} from "@tanstack/react-router";
import { z } from "zod";
import { UserProvider } from "./account/context";
import { InvitePage } from "./account/invite-page";
import { LoginPage } from "./account/login-page";
import { ResetPage } from "./account/reset-page";
import { WaitingText, WaitingTextStatus } from "./account/waiting-text";
import type { Account } from "./api/account";
import { EditPage } from "./editor/edit-page";
import { EmbedBridge } from "./embed/bridge";
import { type Embed, withoutEmbedParam } from "./embed/embed";
import { FolderPage } from "./files/folder-page";
import { OpenPage, openParamsOf } from "./files/open-page";
import { RecentPage } from "./files/recent-page";
import { searchTermOf } from "./files/search";
import { SearchPage } from "./files/search-page";
import { SharedPage } from "./files/shared-page";
import { TrashPage } from "./files/trash-page";
import { UploadsHold } from "./files/uploads-hold";
import { versionParamOf } from "./files/version-view";
import { rememberPerson } from "./lib/last-person";
import { textDrafts } from "./lib/text-drafts";
import { PageFailure } from "./page-failure";
import { m } from "./paraglide/messages";
import { SettingsPage } from "./settings/settings-page";
import { Shell } from "./shell";
import { SignPage } from "./signing/sign-page";
import { usePageTitle } from "./ui/document-title";

/**
 * Routes in code rather than generated from files: a handful of pages, and no generated route
 * tree to keep in sync. The editor has the whole window; the file pages share the shell.
 */
export type RouterContext = {
  queryClient: QueryClient;
  account: Account;
  embed: Embed;
  /** Whether the server signs in through another service (Kontext). */
  oidc: boolean;
};

/**
 * In Kontext's frame, someone without a session is signed in through Kontext without being asked
 * (OIDC `prompt=none`); only when that fails do they see the sign-in page. Never resolves when it
 * goes ahead: the browser is on its way to Kontext.
 */
const signInSilently = async ({ account, embed, oidc }: RouterContext, target: string) => {
  if (!oidc || !embed.takeSilentSignIn()) return;
  // Back without the parameter: coming back with it would allow another try (embed/embed.ts).
  const back = withoutEmbedParam(target);
  try {
    // Von der Anmeldung zurück zur Datei kommt man auch hierher: Der Text wartet dann schon (text-drafts.ts).
    await textDrafts.across(() =>
      account.signInWithProvider({
        callbackURL: back,
        errorCallbackURL: `/login?redirect=${encodeURIComponent(back)}`,
        silent: true,
      }),
    );
  } catch {
    // Dann zeigt die Seite die Anmeldung.
  }
};

/** So lange gilt die Antwort, wer angemeldet ist. */
const SESSION_MS = 5 * 60_000;

/**
 * Wer angemeldet ist, oder `null`. Danach fragt die App neu, bevor sie die Seite öffnet: In einem anderen Tab kann sich
 * jemand anderes angemeldet haben, und die Seite nennt sonst den falschen Namen und hebt Text für die falsche Person
 * auf. Kommt keine Antwort, gilt die alte weiter; der Server prüft ohnehin jede Anfrage selbst.
 */
const whoIsSignedIn = async ({ queryClient, account: { session } }: RouterContext) => {
  const known = queryClient.getQueryData(session.queryKey);
  try {
    return await queryClient.fetchQuery({ ...session, staleTime: SESSION_MS });
  } catch (error) {
    if (known !== undefined) return known;
    throw error;
  }
};

/** Eine Adresse, zu der es keine Seite gibt. */
const NotFound = () => {
  usePageTitle(m.router_not_found_title());
  return (
    <div className="flex flex-col items-start gap-3 p-8 text-sm">
      <p className="m-0">{m.router_not_found()}</p>
      <Link to="/">{m.router_to_my_files()}</Link>
    </div>
  );
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <>
      <EmbedBridge />
      <WaitingTextStatus />
      <Outlet />
      <WaitingText />
      <UploadsHold />
    </>
  ),
  notFoundComponent: NotFound,
});

/**
 * Every page but the sign-in and the two links (invitation, signing) needs a session; without one it
 * sends you there and back after.
 */
const signedInRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "signed-in",
  beforeLoad: async ({ context, location }) => {
    const user = await whoIsSignedIn(context);
    if (!user) {
      await signInSilently(context, location.href);
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
    context.embed.signedIn();
    textDrafts.keepOnlyFor(user.id);
    rememberPerson(user.id);
    return { user };
  },
  component: () => {
    const { user } = signedInRoute.useRouteContext();
    return (
      <UserProvider user={user}>
        <Outlet />
      </UserProvider>
    );
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: z.object({
    redirect: z.string().optional(),
    invite: z.string().optional(),
    mode: z.enum(["signIn", "signUp"]).optional(),
    /** Better Auth's answer when a sign-in through the provider found an account it may not link. */
    error: z.string().optional(),
  }),
  beforeLoad: async ({ context }) => {
    if (await whoIsSignedIn(context)) throw redirect({ to: "/" });
    // Hierher führt jedes Ende einer Sitzung, auch ohne Abmelden; die Seite lädt dabei nicht neu.
    forgetCopiedImages();
    textDrafts.pickUp();
  },
  component: () => {
    const { redirect, invite, mode, error } = loginRoute.useSearch();
    return (
      <LoginPage
        redirect={redirect}
        invite={invite}
        mode={mode}
        linkProvider={error === "account_not_linked"}
        locked={error === "ACCOUNT_LOCKED"}
      />
    );
  },
});

/** A link someone shared: readable before signing in, accepted after (account/invite-page.tsx). */
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: () => <InvitePage token={inviteRoute.useParams().token} />,
});

/** Ein Link zum Zurücksetzen des Passworts, den ein Admin weitergab: ohne Anmeldung (account/reset-page.tsx). */
const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset/$token",
  component: () => <ResetPage token={resetRoute.useParams().token} />,
});

/** A link to sign a PDF: for someone without an account, never behind the sign-in (signing/sign-page.tsx). */
const signRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign/$token",
  component: () => <SignPage token={signRoute.useParams().token} />,
});

const shellRoute = createRoute({ getParentRoute: () => signedInRoute, id: "shell", component: Shell });

const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  component: () => <FolderPage folderId={null} />,
});

const folderRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/folders/$folderId",
  component: () => {
    const { folderId } = folderRoute.useParams();
    return <FolderPage key={folderId} folderId={folderId} />;
  },
});

const recentRoute = createRoute({ getParentRoute: () => shellRoute, path: "/recent", component: RecentPage });

/** The term is read from the address by hand, as in openRoute: "2024" stays text (files/search.ts). */
const searchRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/search",
  component: () => (
    <SearchPage term={searchTermOf(useLocation({ select: (location) => location.searchStr }))} />
  ),
});

const sharedRoute = createRoute({ getParentRoute: () => shellRoute, path: "/shared", component: SharedPage });

const trashRoute = createRoute({ getParentRoute: () => shellRoute, path: "/trash", component: TrashPage });

const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/settings",
  component: SettingsPage,
});

const editRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/edit/$fileId",
  component: () => {
    const { fileId } = editRoute.useParams();
    const version = versionParamOf(useLocation({ select: (location) => location.searchStr }));
    return <EditPage key={`${fileId}:${version}`} fileId={fileId} version={version} />;
  },
});

/** Another app hands over a file by a link (files/open-page.tsx); signed in first, like every page. */
const openRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/open",
  component: () => {
    const { url, name } = openParamsOf(useLocation({ select: (location) => location.searchStr }));
    return <OpenPage url={url} name={name} />;
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  inviteRoute,
  resetRoute,
  signRoute,
  signedInRoute.addChildren([
    shellRoute.addChildren([
      homeRoute,
      folderRoute,
      recentRoute,
      searchRoute,
      sharedRoute,
      trashRoute,
      settingsRoute,
    ]),
    editRoute,
    openRoute,
  ]),
]);

/** `history`: where the route lives; the browser's path by default, after the "#" in the demo. */
export const createAppRouter = (context: RouterContext, history?: RouterHistory) =>
  createRouter({
    routeTree,
    context,
    defaultPreload: "intent",
    defaultErrorComponent: PageFailure,
    ...(history ? { history } : {}),
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface HistoryState {
    /** Die Version, die die Versionsleiste gerade wiederhergestellt hat (editor/version-bar.tsx). */
    restoredVersion?: number;
  }
}
