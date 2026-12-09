/**
 * Schreibzeug from a server of its own as an app of the browser (a PWA): own window, icon in the
 * dock or start menu. The manifest (public/manifest.webmanifest) and the service worker
 * (public/sw.js) are only offered where nothing else is the installed app: not in Kontext's frame
 * (Kontext is), not in the desktop app (it is one) and not on its local server or in the demo
 * (`/api/info` says "local" there).
 */
import type { ServerInfo } from "@schreibzeug/files-api";

export type InstallContext = { info: ServerInfo; embedded: boolean; desktop: boolean };

export const belongsInstalled = ({ info, embedded, desktop }: InstallContext): boolean =>
  info.mode === "server" && !embedded && !desktop;

/** The part of `navigator.serviceWorker` used here; absent in browsers or pages without it. */
type Workers = Pick<ServiceWorkerContainer, "register">;

/**
 * Links the manifest and registers the service worker, which is what browsers ask for before they
 * offer "Install". A browser that refuses the worker (no HTTPS, blocked by a policy) only loses
 * that offer; the app works the same.
 */
export const makeInstallable = async (doc: Document, workers: Workers | undefined): Promise<void> => {
  const link = doc.createElement("link");
  link.rel = "manifest";
  link.href = "/manifest.webmanifest";
  doc.head.append(link);
  await workers?.register("/sw.js").catch(() => undefined);
};
