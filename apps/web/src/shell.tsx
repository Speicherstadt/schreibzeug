import { useMutation } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  Clock,
  EllipsisVertical,
  FolderClosed,
  LogOut,
  PenLine,
  Settings,
  Trash2,
  Users,
} from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useUser } from "./account/context";
import { initialsOf } from "./account/initials";
import { useSignOut } from "./account/use-sign-out";
import { rootLabel, useFiles } from "./api/context";
import { DemoNotice } from "./demo/demo-notice";
import { inDesktopApp, runDesktopCommand } from "./desktop";
import { usePrefetchEngine } from "./editor/prefetch-engine";
import { useEmbed } from "./embed/bridge";
import { PageStatus } from "./files/page-status";
import { SearchField } from "./files/search-field";
import { InShell } from "./page-failure";
import { m } from "./paraglide/messages";
import { LowSpaceNotice } from "./storage/low-space-notice";
import { StorageMeter } from "./storage/storage-meter";
import { Button } from "./ui/button";
import { MenuButton } from "./ui/menu";

/** What the desktop app's menu bar held: where the window works. */
const DesktopMenu = ({ local }: { local: boolean }) => (
  <div className="ml-auto">
    <MenuButton
      label={m.shell_workplace()}
      variant="ghost"
      up
      align="right"
      groups={[
        [
          ...(local
            ? []
            : [{ label: m.shell_this_computer(), onSelect: () => runDesktopCommand("work-locally") }]),
          { label: m.shell_choose_folder(), onSelect: () => runDesktopCommand("choose-folder") },
          { label: m.shell_connect_server(), onSelect: () => runDesktopCommand("choose-server") },
        ],
      ]}
    >
      <EllipsisVertical size={16} />
    </MenuButton>
  </div>
);

const NavLink = ({
  to,
  icon,
  children,
}: {
  to: "/" | "/recent" | "/shared" | "/trash" | "/settings";
  icon: ReactNode;
  children: ReactNode;
}) => (
  <Link
    to={to}
    activeOptions={{ exact: to === "/" }}
    // Mit erzwungenen Farben fällt die Fläche weg; dort zeigt ein Rand, wo man ist.
    className="flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 whitespace-nowrap text-sm text-[var(--muted-foreground)] no-underline hover:bg-[var(--muted)] hover:text-[var(--foreground)] data-[status=active]:bg-[var(--muted)] data-[status=active]:font-medium data-[status=active]:text-[var(--foreground)] forced-colors:data-[status=active]:border forced-colors:data-[status=active]:px-[calc(0.625rem-1px)]"
  >
    {icon}
    {children}
  </Link>
);

const Avatar = ({ name }: { name: string }) => (
  <span
    aria-hidden
    className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-xs font-semibold"
  >
    {initialsOf(name)}
  </span>
);

/** The name and below it the email address (or where the files are), cut off where too long. */
const Identity = ({ local }: { local: boolean }) => {
  const user = useUser();
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-sm font-medium" data-testid="user-name">
        {user.name}
      </span>
      <span className="truncate text-xs text-[var(--muted-foreground)]">
        {import.meta.env.MODE === "demo" ? m.shell_demo() : local ? m.shell_this_computer() : user.email}
      </span>
    </span>
  );
};

/** Das Abmelden für die Knöpfe hier; `failed` sagt, warum es nicht ging. */
const useSignOutButton = () => {
  const { mutate, error } = useMutation({ mutationFn: useSignOut() });
  return { signOut: () => mutate(), failed: error && m.shell_sign_out_failed({ reason: error.message }) };
};

const SignOutFailure = ({ message, className }: { message: string; className: string }) => (
  <p role="alert" className={`m-0 text-sm text-[var(--danger)] ${className}`}>
    {message}
  </p>
);

/** Who is signed in, and the way out; on this computer there is nobody to sign out. */
const AccountBox = () => {
  const user = useUser();
  const local = useFiles().info.mode === "local";
  const { signOut, failed } = useSignOutButton();
  return (
    <>
      {failed && <SignOutFailure message={failed} className="hidden px-1.5 md:block" />}
      <div className="hidden items-center gap-2 border-t border-[var(--border)] px-1.5 pt-3 md:flex">
        <Avatar name={user.name} />
        <Identity local={local} />
        {inDesktopApp() && <DesktopMenu local={local} />}
        {!local && (
          <Button
            variant="ghost"
            className={inDesktopApp() ? "" : "ml-auto"}
            aria-label={m.shell_sign_out()}
            title={m.shell_sign_out()}
            onClick={signOut}
          >
            <LogOut size={16} />
          </Button>
        )}
      </div>
    </>
  );
};

/** The same on a phone, where the side menu is a bar: the way out hides behind the person's initials. */
const AccountMenu = ({ signOut }: { signOut: () => void }) => {
  const user = useUser();
  return (
    <div className="ml-auto shrink-0 md:hidden">
      <MenuButton
        label={m.shell_account({ initials: initialsOf(user.name) })}
        variant="ghost"
        touch
        align="right"
        header={<Identity local={false} />}
        groups={[[{ label: m.shell_sign_out(), icon: <LogOut size={16} />, onSelect: signOut }]]}
      >
        <Avatar name={user.name} />
      </MenuButton>
    </div>
  );
};

/** The app's name, on a phone with the account beside it; why signing out failed stands in a row of its own. */
const Masthead = ({ local }: { local: boolean }) => {
  const { signOut, failed } = useSignOutButton();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center">
        {/* Bei großer Schrift gibt die Versionsnummer nach, nicht der Konto-Knopf daneben. */}
        <Link to="/" className="flex min-w-0 items-center gap-2 px-1.5 text-[var(--foreground)] no-underline">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]">
            <PenLine size={16} />
          </span>
          {/* i18n-ignore: the product name */}
          <span className="text-[15px] font-semibold tracking-tight">Schreibzeug</span>
          <span className="truncate text-xs text-[var(--muted-foreground)]" data-testid="app-version">
            {`v${import.meta.env.APP_VERSION}`}
          </span>
        </Link>
        {!local && <AccountMenu signOut={signOut} />}
      </div>
      {failed && <SignOutFailure message={failed} className="px-1.5 md:hidden" />}
    </div>
  );
};

/** So viele Pixel neben dem aktiven Punkt bleiben frei, damit der Nachbar mit seinem Symbol hereinschaut. */
const NEIGHBOUR_PEEK = 32;

/**
 * Schiebt den aktiven Punkt ganz in die Leiste, so weit wie nötig: beim Öffnen, bei jedem Wechsel und wenn sich eine
 * Breite ändert, weil die Schrift geladen ist oder das Handy gedreht wurde. Ab `md` scrollt die Navigation nicht,
 * dort geschieht nichts.
 */
const useActiveAreaInView = () => {
  const ref = useRef<HTMLElement>(null);
  const pathname = useLocation({ select: (location) => location.pathname });
  // biome-ignore lint/correctness/useExhaustiveDependencies: der Pfad bestimmt, welcher Punkt aktiv ist
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    // Meldet sich auch gleich nach dem Anmelden einmal, noch bevor die Seite gezeichnet wird.
    const sizes = new ResizeObserver(() => {
      const view = bar.getBoundingClientRect();
      const active = bar.querySelector('[aria-current="page"]')?.getBoundingClientRect();
      if (!active) return;
      // Luft auf beiden Seiten, höchstens so viel, dass der Punkt noch hineinpasst; ein breiterer zeigt seinen Anfang.
      const room = Math.max(0, Math.min(NEIGHBOUR_PEEK, Math.floor((view.width - active.width) / 2)));
      // Auf ganze Pixel nach außen gerundet: `scrollIntoView` lässt einen Bruchteil abgeschnitten.
      bar.scrollLeft += Math.min(
        Math.floor(active.left - view.left) - room,
        Math.max(0, Math.ceil(active.right - view.right) + room),
      );
    });
    for (const box of [bar, ...bar.children]) sizes.observe(box);
    return () => sizes.disconnect();
  }, [pathname]);
  return ref;
};

/** The areas of the file pages. On a phone one row that scrolls sideways, not a page wider than the screen. */
const Areas = () => {
  const { info } = useFiles();
  const local = info.mode === "local";
  const bar = useActiveAreaInView();
  return (
    <nav
      ref={bar}
      aria-label={m.shell_areas()}
      className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
    >
      <NavLink to="/" icon={<FolderClosed size={16} />}>
        {rootLabel(info)}
      </NavLink>
      <NavLink to="/recent" icon={<Clock size={16} />}>
        {m.shell_recent()}
      </NavLink>
      {!local && (
        <NavLink to="/shared" icon={<Users size={16} />}>
          {m.shell_shared()}
        </NavLink>
      )}
      {!local && (
        <NavLink to="/trash" icon={<Trash2 size={16} />}>
          {m.shell_trash()}
        </NavLink>
      )}
      {/* Also on this computer: the settings hold the language there (settings-page.tsx). */}
      <NavLink to="/settings" icon={<Settings size={16} />}>
        {m.shell_settings()}
      </NavLink>
    </nav>
  );
};

/**
 * The frame of the file pages: the navigation on the left, the page on the right. Files on this
 * computer are nobody else's, and deleting moves them into the system's trash.
 */
export const Shell = () => {
  const { info } = useFiles();
  const local = info.mode === "local";
  usePrefetchEngine(local || inDesktopApp());
  // In Kontext's frame Kontext shows the name, the account and the way out.
  const { embedded } = useEmbed();
  return (
    <div className="flex h-full min-w-0 flex-col md:flex-row">
      <aside className="flex min-w-0 shrink-0 flex-col gap-4 border-b border-[var(--border)] p-3 md:w-60 md:border-r md:border-b-0">
        {!embedded && <Masthead local={local} />}
        <Areas />
        <div className="mt-auto flex flex-col gap-2">
          {import.meta.env.MODE === "demo" && <DemoNotice />}
          {!local && <StorageMeter />}
          {!embedded && <AccountBox />}
        </div>
      </aside>
      {/* Der Platz, nach dem sich die Dateilisten richten (files/node-table-head.tsx). Hier, wo gescrollt wird, nicht um
          die Liste: Vor Safari 18.4 grenzt `@container` auch das Layout ein, und die Menüs der Zeilen lägen unter der
          Fehlermeldung und ließen sich nicht zu Ende scrollen. */}
      <main className="@container min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto flex min-h-full max-w-5xl flex-col gap-4 p-4 md:p-8">
          {/* The local server has no search (apps/local); there the field is left out. */}
          {!local && <SearchField />}
          <LowSpaceNotice />
          <PageStatus>
            <InShell value>
              <Outlet />
            </InShell>
          </PageStatus>
        </div>
      </main>
    </div>
  );
};
