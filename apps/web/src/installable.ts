/**
 * Schreibzeug von einem eigenen Server als App des Browsers (eine PWA): eigenes Fenster, Symbol im
 * Dock oder Startmenü. Das Manifest (public/manifest.webmanifest) und das Symbol für Safari werden nur
 * dort verlinkt, wo nichts anderes die installierte App ist: nicht in Kontexts Rahmen (das ist
 * Kontext), nicht in der Desktop-App (sie ist eine) und nicht auf ihrem lokalen Server oder in der
 * Demo (`/api/info` sagt dort "local").
 *
 * Safari nimmt für den Home-Bildschirm den Link `apple-touch-icon` auf ein PNG
 * (developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/
 * ConfiguringWebApplications/ConfiguringWebApplications.html, „Specifying a Webpage Icon for Web
 * Clip“). Die Kachel ist `favicon.svg` ohne Rand und runde Ecken.
 *
 * Kein Service Worker: Chromium bietet das Installieren schon mit dem Manifest an („we have removed
 * the requirement to have a service worker“, developer.chrome.com/blog/update-install-criteria; die
 * Nachfrage und das Symbol in der Adressleiste folgen in aktuellen Versionen, e2e/install.spec.ts),
 * Safari hat nie einen verlangt, und ohne ihn bleibt nichts von den Antworten des Servers im Browser.
 */
import type { ServerInfo } from "@schreibzeug/files-api";

export type InstallContext = { info: ServerInfo; embedded: boolean; desktop: boolean };

export const belongsInstalled = ({ info, embedded, desktop }: InstallContext): boolean =>
  info.mode === "server" && !embedded && !desktop;

const addLink = (doc: Document, rel: string, href: string): void => {
  const link = doc.createElement("link");
  link.rel = rel;
  link.href = href;
  doc.head.append(link);
};

export const makeInstallable = (doc: Document): void => {
  addLink(doc, "manifest", "/manifest.webmanifest");
  addLink(doc, "apple-touch-icon", "/apple-touch-icon.png");
};
