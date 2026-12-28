import type { MovedAnchors } from "@speicherstadt/docs";

/** Abschnitte, die auf andere Seiten umgezogen sind: Alte Links landen weiter richtig (check:dist prüft die Ziele). */
export const movedAnchors: MovedAnchors = {
  accessibility: {
    "how-it-is-checked": "accessibility#where-it-falls-short",
  },
  accounts: {
    server: "accounts#accounts",
    "web-app": "accounts#accounts",
    tests: "accounts#accounts",
  },
  collaboration: {
    "waiting-for-the-first-editor": "collaboration#joining-a-session",
    "the-engine-side": "collaboration#collaboration",
    messages: "collaboration#collaboration",
    "two-in-one-cell": "collaboration#names-over-the-cursors",
    "one-saves-at-a-time": "collaboration#saving",
    "commenting-together": "collaboration#comments",
    "typing-while-the-engine-is-busy": "collaboration#limits",
    "joining-paragraphs": "collaboration#limits",
    "undo-with-several-people": "collaboration#limits",
    "when-an-engine-fails": "collaboration#losing-the-connection",
    "leaving-the-document": "collaboration#saving",
    "saving-with-an-open-cell": "collaboration#names-over-the-cursors",
    "undo-after-a-save": "collaboration#limits",
    "restarting-the-server": "collaboration#losing-the-connection",
    tests: "collaboration#collaboration",
  },
  desktop: {
    building: "development#development",
    "patched-tauri-cli": "development#development",
    tests: "development#checks",
    next: "desktop#the-desktop-app",
  },
  "e-invoice": {
    tests: "e-invoice#checked-against-the-rules",
  },
  files: {
    data: "files#files",
    "version-authors": "files#versions",
    "looking-at-a-version": "files#versions",
    api: "files-api#api",
    "signing-routes": "files-api#signing-routes",
    "running-it": "installation#settings",
    tests: "files#files",
  },
  installation: {
    "health-check": "installation#the-image",
    hardening: "server-setup#hardening",
    "signing-certificate": "server-setup#signing-certificate",
    "behind-a-reverse-proxy": "server-setup#behind-a-reverse-proxy",
    "with-the-server-stopped": "backups#with-the-server-stopped",
    restore: "backups#restore",
    troubleshooting: "troubleshooting#troubleshooting",
  },
  kontext: {
    messages: "kontext#embedded",
    "tokens-from-kontext": "kontext#sign-out",
    tests: "kontext#schreibzeug-in-kontext",
  },
  mcp: {
    "the-endpoint": "mcp#connecting",
    tests: "mcp#mcp-server",
  },
  pdf: {
    "opening-and-saving": "pdf#pdfs",
    "commenting-not-designing": "pdf#the-tools",
    pens: "pdf#the-tools",
    links: "pdf#the-tools",
    together: "pdf#copying",
    tests: "pdf#pdfs",
  },
  text: {
    "claude-and-other-mcp-clients": "mcp#tools",
    tests: "text#markdown-and-text-files",
  },
};
