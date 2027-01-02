import { defineConfig, devices } from "@playwright/test";
import { E2E_ARCHIVE_PORT } from "./archive";
import { CSP_REPORTS } from "./csp-reports";
import { E2E_DEMO_URL, E2E_DEMO_WEB_PORT } from "./demo";
import { E2E_EMBEDDED_PORT, E2E_EMBEDDED_WEB_PORT, E2E_KONTEXT_PORT, E2E_KONTEXT_URL } from "./kontext";
import { E2E_LOCAL_PORT as localPort, E2E_LOCAL_WEB_PORT as localWebPort } from "./local";
import { E2E_MAIL_PORT, E2E_MAIL_REFUSES, E2E_MAIL_URL, E2E_SMTP_PORT } from "./mail";
import { PICTURE_LOCALE } from "./ui-text";

/** Ports of their own, so a development server that is already running does not get in the way. */
const webPort = 5174;
const serverPort = 3100;

/**
 * Vite für die Tests, ohne V8s schnelle Aufrufe in C++: Mit ihnen stürzte Node in der CI ab („Lazy deopt after a
 * fast API call with return value is unsupported“, in `Buffer.byteLength` zu einer großen Antwort), und jeder Test
 * danach schlug fehl. Als Argument, denn in NODE_OPTIONS lehnt Node die Option ab. Ab Node 26.14.0 ist der Fehler
 * behoben (nodejs/node#67136); hat das Playwright-Image der CI diese Version, kann die Option weg.
 */
const vite = "node --no-turbo-fast-api-calls node_modules/vite/bin/vite.js";

/**
 * Chromium, oder ein schon installiertes statt Playwrights eigenem Download, etwa in einer Sandbox
 * ohne Zugang zum Browser-CDN: PLAYWRIGHT_CHROMIUM_PATH=/pfad/zu/chrome bun run test:e2e
 */
const chrome = {
  ...devices["Desktop Chrome"],
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
    : {}),
};

/**
 * Die Hauptabläufe, auch in Firefox und WebKit: öffnen, tippen, speichern und wieder öffnen in
 * jedem Editor, zwei Personen in einer Datei, die Dateiseiten. Bildvergleiche bleiben bei Chromium.
 */
const otherBrowserSpecs = [
  "word-roundtrip.spec.ts",
  "spreadsheet.spec.ts",
  "formula-bar.spec.ts",
  "presentation.spec.ts",
  "pdf.spec.ts",
  "text.spec.ts",
  "collaboration.spec.ts",
  "files.spec.ts",
  "pdf-copy-browsers.spec.ts",
  "clipboard-menu.spec.ts",
];

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // Der Lauf schlägt fehl, wenn die Content-Security-Policy etwas verweigert hat (csp-reports.ts).
  globalSetup: "./csp-reports.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${webPort}`,
    // In der CI erst bei der Wiederholung nach einem Fehlschlag: Jeden Test aufzuzeichnen kostet Rechenzeit, und
    // was gelingt, wird verworfen.
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    // The specs read the German interface; the browser's language decides it (project.inlang).
    locale: "de-DE",
    acceptDownloads: true,
  },
  projects: [
    {
      name: "chromium",
      testMatch: "**/*.spec.ts",
      use: { ...chrome, viewport: { width: 1280, height: 900 } },
    },
    // Jede Nacht auf main: die Specs der Hauptabläufe in den anderen Engines (browsers.yml, #159).
    {
      name: "firefox",
      testMatch: otherBrowserSpecs,
      use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 900 } },
    },
    {
      // WebKit ohne den macOS-User-Agent von devices["Desktop Safari"]: Die Engine hielte den Browser
      // für einen Mac (sdkjs common/browser.js, isMacOs aus dem User-Agent) und erwartete Cmd, wo die
      // Specs Strg drücken.
      name: "webkit",
      testMatch: otherBrowserSpecs,
      use: { browserName: "webkit", viewport: { width: 1280, height: 900 } },
    },
    {
      // test-files/fidelity against their reference pictures (formats.fidelity.ts).
      name: "fidelity",
      testMatch: "**/*.fidelity.ts",
      snapshotPathTemplate: "{testDir}/../test-files/fidelity/screenshots/{arg}{ext}",
      expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001 } },
      use: { ...chrome, viewport: { width: 1280, height: 900 } },
    },
    {
      // docs/screenshots, taken by hand (screenshots.shot.ts); one after the other, on one seed.
      name: "screenshots",
      testMatch: "**/*.shot.ts",
      fullyParallel: false,
      use: {
        ...chrome,
        viewport: { width: 1280, height: 800 },
        // The interface in the run's language (SCREENSHOT_LANG, ui-text.ts), with the German sample files.
        locale: PICTURE_LOCALE,
        timezoneId: "Europe/Berlin",
      },
    },
  ],
  webServer: [
    {
      // An empty database and data folder for every run (server.ts).
      command: "bun e2e/server.ts",
      cwd: "..",
      url: `http://localhost:${serverPort}/api/health`,
      env: { E2E_SERVER_PORT: String(serverPort) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `${vite} --port ${webPort} --strictPort --bypass-lock`,
      cwd: "../apps/web",
      url: `http://localhost:${webPort}`,
      env: { SCHREIBZEUG_API_URL: `http://localhost:${serverPort}`, SCHREIBZEUG_CSP_REPORTS: CSP_REPORTS },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // A folder of its own on every run (local-server.ts).
      command: "bun e2e/local-server.ts",
      cwd: "..",
      url: `http://localhost:${localPort}/api/health`,
      env: { E2E_LOCAL_PORT: String(localPort) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `${vite} --port ${localWebPort} --strictPort --bypass-lock`,
      cwd: "../apps/web",
      url: `http://localhost:${localWebPort}`,
      env: { SCHREIBZEUG_API_URL: `http://localhost:${localPort}`, SCHREIBZEUG_CSP_REPORTS: CSP_REPORTS },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // An app that hands over files by a link and takes documents (fake-archive.ts, open.spec.ts, save-to-archive.spec.ts).
      command: "bun e2e/fake-archive.ts",
      cwd: "..",
      url: `http://localhost:${E2E_ARCHIVE_PORT}/health`,
      env: { E2E_ARCHIVE_PORT: String(E2E_ARCHIVE_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // Kontext as far as Schreibzeug sees it: sign-in provider and frame (fake-kontext.ts).
      command: "bun e2e/fake-kontext.ts",
      cwd: "..",
      url: `http://localhost:${E2E_KONTEXT_PORT}/health`,
      env: { E2E_KONTEXT_PORT: String(E2E_KONTEXT_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // The mail server the one below sends through (mail.ts).
      command: "bun apps/server/test/fake-mail-server.ts",
      cwd: "..",
      url: `${E2E_MAIL_URL}/health`,
      env: {
        E2E_SMTP_PORT: String(E2E_SMTP_PORT),
        E2E_MAIL_PORT: String(E2E_MAIL_PORT),
        E2E_MAIL_REFUSES,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // A server that signs in through it, on a data folder of its own (kontext-server.ts).
      command: "bun e2e/kontext-server.ts",
      cwd: "..",
      url: `http://localhost:${E2E_EMBEDDED_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `${vite} --port ${E2E_EMBEDDED_WEB_PORT} --strictPort --bypass-lock`,
      cwd: "../apps/web",
      url: `http://localhost:${E2E_EMBEDDED_WEB_PORT}`,
      env: {
        SCHREIBZEUG_API_URL: `http://localhost:${E2E_EMBEDDED_PORT}`,
        // Kontext zeigt diese App in seinem Frame, wie es der Server erlaubt (kontext-server.ts).
        SCHREIBZEUG_EMBED_ORIGIN: E2E_KONTEXT_URL,
        SCHREIBZEUG_CSP_REPORTS: CSP_REPORTS,
      },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // The demo: the app with its server in the page, under the path GitHub Pages serves it at (demo.spec.ts).
      command: `${vite} --mode demo --port ${E2E_DEMO_WEB_PORT} --strictPort --bypass-lock`,
      cwd: "../apps/web",
      url: E2E_DEMO_URL,
      env: { SCHREIBZEUG_CSP_REPORTS: CSP_REPORTS },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
