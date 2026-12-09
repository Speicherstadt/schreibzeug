/**
 * Schreibzeug from a server of its own as an app of the browser (a PWA): own window, icon in the
 * dock or start menu. The manifest (public/manifest.webmanifest) is only linked where nothing else
 * is the installed app: not in Kontext's frame (Kontext is), not in the desktop app (it is one) and
 * not on its local server or in the demo (`/api/info` says "local" there).
 *
 * No service worker: Chromium offers to install with a manifest alone ("we have removed the
 * requirement to have a service worker", developer.chrome.com/blog/update-install-criteria; the
 * prompt and the address bar's icon follow in current versions, e2e/install.spec.ts), Safari never
 * asked for one, and without one nothing of the server's answers stays in the browser.
 */
import type { ServerInfo } from "@schreibzeug/files-api";

export type InstallContext = { info: ServerInfo; embedded: boolean; desktop: boolean };

export const belongsInstalled = ({ info, embedded, desktop }: InstallContext): boolean =>
  info.mode === "server" && !embedded && !desktop;

export const makeInstallable = (doc: Document): void => {
  const link = doc.createElement("link");
  link.rel = "manifest";
  link.href = "/manifest.webmanifest";
  doc.head.append(link);
};
