import { createMiddleware } from "hono/factory";

/**
 * Die Inline-Skripte der Seiten, in denen die Engine läuft (engine/frame/editor/<editor>/main/index.html):
 * der Schalter für das flache Aussehen und das Fehlerprotokoll. Über ihren Hash erlaubt, so läuft
 * kein anderes Inline-Skript; test/security-headers.test.ts schlägt fehl, wenn sich das Skript einer
 * Seite ändert und sein Hash hier nicht.
 */
export const ENGINE_INLINE_SCRIPTS = [
  // word und slide
  "'sha256-YV7nPd3dfagPXkMuRIaqg30TWIzNgVo9jD8w2oK47xY='",
  // cell
  "'sha256-IOqns0B3AUHWMSPk0q8PM9b/izdDqX3yH6MFcWfNDKc='",
  // pdf
  "'sha256-DJCcb2KIgkarFmzTE2rz4Ky19fweIGESjRCJ1c9KOKM='",
] as const;

/**
 * Die Seiten der Editoren, in denen Aufträge eines Assistenten laufen (MCP, packages/editor-core
 * src/agent.ts): Text, Tabelle, Präsentation, nicht PDF. Pfad nach packages/editor-core src/frame.ts.
 */
const BUILDER_FRAME = /\/engine\/[^/]+\/frame\/editor\/(word|cell|slide)\/main\/index\.html$/;

/** Ob ein Pfad (ohne Query) eine Seite ist, in der die Engine Builder-Skripte ausführt. */
export const isBuilderFrame = (path: string): boolean => BUILDER_FRAME.test(path);

export type AppPolicyOptions = {
  /** Die eine Seite, die die App in einem Frame zeigen darf (Kontext, SCHREIBZEUG_EMBED_ORIGIN). */
  embedOrigin?: string | undefined;
  /** Für die Seite eines Editors, in der Builder-Skripte laufen (isBuilderFrame). */
  builderFrame?: boolean | undefined;
  /** Weitere Inline-Skripte über ihren Hash: die des Entwicklungsservers (apps/web/csp-plugin.ts). */
  scriptHashes?: readonly string[];
};

/**
 * Was die App, die Frames der Engine und ihre Worker laden und ausführen dürfen (docs/installation.md,
 * „Hardening“). Skripte nur von diesem Server, nie aus einem Dokument: Ein Skript, das ein Dokument in
 * die Seite schmuggelt, ein `<object>` oder ein `<base>`, das woandershin zeigt, läuft nicht.
 */
export const appPolicy = ({ embedOrigin, builderFrame = false, scriptHashes = [] }: AppPolicyOptions = {}) =>
  [
    "default-src 'self'",
    [
      "script-src 'self'",
      // Die Engine übersetzt WebAssembly (x2t, Schriften, PDF-Renderer, Rechtschreibung, Texterkennung).
      // 'wasm-unsafe-eval' erlaubt nur das, keine Zeichenketten als JavaScript (CSP Level 3, 4.5.1 gegen
      // 4.4.1 „unsafe-eval“).
      "'wasm-unsafe-eval'",
      // Ein Auftrag eines Assistenten ist ein Builder-Skript, das sdkjs als Zeichenkette ausführt
      // (common/apiBase.js callCommand → common/plugins.js, eval in _safePluginEval). Nur in den Seiten,
      // in denen er läuft; Makros und eigene Funktionen bleiben abgeschaltet (engine/scripts/prepare.ts).
      ...(builderFrame ? ["'unsafe-eval'"] : []),
      ...ENGINE_INLINE_SCRIPTS,
      ...scriptHashes,
    ].join(" "),
    // 'unsafe-inline' für Styles: sdkjs und jQuery schreiben `style`-Attribute in ihr Markup, React
    // und Vite setzen `<style>`-Elemente in die Seite. CSS führt kein Skript aus.
    "style-src 'self' 'unsafe-inline'",
    // data: und blob:: Bilder in einem Dokument, die Seiten, die die Engine zeichnet, die Bilder
    // eines Drucks.
    "img-src 'self' data: blob:",
    // blob:: Die Engine holt die Bilder eines Dokuments von den Blob-URLs, die editor-core ihr gibt
    // (packages/editor-core/src/document.ts provideMedia). 'self' umfasst die WebSockets dieses Servers.
    "connect-src 'self' blob:",
    // blob:: das PDF im versteckten Frame, der es druckt (apps/web src/editor/pdf.ts).
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Wer die App in einem Frame zeigen darf: die App selbst (die Engine läuft in eigenen Frames) und
    // die eine Seite, die sie einbettet (Kontext), keine andere.
    `frame-ancestors 'self'${embedOrigin ? ` ${embedOrigin}` : ""}`,
  ].join("; ");

/** Die API antwortet mit Daten, nie mit einer Seite: Darin darf nichts laden, laufen oder gerahmt werden. */
export const API_POLICY = "default-src 'none'; frame-ancestors 'none'";

/**
 * Die Header jeder Antwort des Servers, egal welcher Proxy davor steht: eine Content-Security-Policy
 * (die der App aus webRoutes, sonst die der API), `nosniff` (ein Browser nimmt jede Datei als den Typ,
 * mit dem sie kommt) und `Referrer-Policy: same-origin`. Nicht `no-referrer`: Damit setzt ein Browser
 * nach dem Fetch-Standard („append a request `Origin` header“) bei POST `Origin: null`, und auf der
 * Seite zum Unterschreiben (/sign/<token>) ist der Link das Recht selbst, den die Prüfung der Herkunft
 * als Rückfall aus dem Referer liest (auth/origin.ts); `same-origin` schickt ihn nur an diesen Server.
 */
export const securityHeaders = () =>
  createMiddleware(async (c, next) => {
    await next();
    // Nach der Antwort, nicht nach der Anfrage: Ein übernommener WebSocket (101) hat keine Seite zu
    // schützen, und `new Response` (c.header auf einer fertigen Antwort) nimmt 101 nicht überall.
    if (c.res.status === 101) return;
    if (!c.res.headers.has("content-security-policy")) c.header("content-security-policy", API_POLICY);
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "same-origin");
  });
