---
description: >-
  How Schreibzeug is built: a single-page app with the Euro-Office engine in the browser, a Bun
  server for files and collaboration, and the workspaces.
---

# Architecture { #architecture }

Schreibzeug is a single-page app that edits office files with the Euro-Office engine in the
browser, and a Bun server that stores the files and relays collaboration.
The same app runs in the browser and in the Tauri desktop app.

```
apps/web (React SPA) ──HTTP /api──▶ apps/server (Bun + Hono) ──▶ SQLite (tree, versions, accounts)
   │                                         │                └─▶ data/blobs (file bytes)
   └─ iframe: engine (sdkjs + x2t)           ├─ WebSocket relay (collaboration)
MCP client (Claude Code) ──HTTP /mcp────────▶└─ MCP tools (packages/mcp) → the same /api
```

## Workspaces { #workspaces }

| Workspace | What it does |
|---|---|
| `packages/editor-core` | The only code that calls `sdkjs`: loads the engine, opens and saves files, turns engine events into a store, for the text, spreadsheet, presentation and PDF editors. No framework. See [the engine](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md) and [PDFs](pdf.md). |
| `packages/text-editor` | The editor for Markdown and plain text files on CodeMirror 6, without a UI framework: reads and writes a file's own encoding and line endings, the live preview, the toolbar's Markdown commands, the split view's preview. See [Markdown and text files](text.md). |
| `packages/mcp` | The MCP server's tools for Claude Code and other clients: finding, reading, managing and creating files, each through the files API with the caller's token. See [the MCP server](mcp.md). |
| `packages/files-api` | The contract between server and clients: Zod schemas for names, nodes, versions, errors and the relay's own messages. |
| `packages/einvoice` | E-invoices: finds and reads the invoice XML that a ZUGFeRD or Factur-X PDF carries (CII and UBL, via `@speicherstadt/einvoice`), and writes one: reads an invoice from a document's text, writes Factur-X XML (EN 16931, also via `@speicherstadt/einvoice`) and turns the PDF/A into a ZUGFeRD PDF/A-3. See [E-invoices](e-invoice.md). |
| `packages/pdf-ocr` | Searchable scans: finds the pages of a PDF without text and lays recognized text invisibly over them. See [PDFs](pdf.md#text-recognition). |
| `packages/pdf-sign` | Digital signatures in PDFs: signs with a PKCS#12 certificate (PAdES), with a timestamp on request, checks the signatures a PDF contains, puts a drawn signature into fields, and writes the pages of the audit report. See [PDFs](pdf.md#digital-signatures). |
| `packages/ooxml` | Builds minimal Office Open XML packages (.docx, .xlsx, .pptx): empty files for the server, test files for the tests; reads the text of a .docx (for [e-invoices](e-invoice.md) and the [MCP server](mcp.md)), the sheets of an .xlsx and the slides of a .pptx; corrects what the converter writes ([pictures](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-images.md#images), comments). |
| `apps/server` | The files API on Bun with Hono, Drizzle and SQLite (`bun:sqlite`). See [Files](files.md); accounts with Better Auth in `src/auth/`, see [Accounts](accounts.md). The relay for collaboration in `src/collab/`, see [Collaboration](collaboration.md). |
| `apps/local` | The desktop app's local server: the same files API over a folder on the computer, for one person, without accounts. See [the desktop app](desktop.md#files-on-this-computer). |
| `apps/desktop` | The desktop app (Tauri 3, alpha) for Windows, macOS and Linux: the files on this computer through `apps/local`, or a window to a Schreibzeug server. See [the desktop app](desktop.md). |
| `apps/web` | The React interface: file pages (`src/files/`), the editor page, routes in `src/router.tsx`, the typed API client in `src/api/`, the conversation with Kontext when it is shown in Kontext's frame (`src/embed/`, see [Schreibzeug in Kontext](kontext.md)), the demo without a server (`src/demo/`, see [Development](development.md#the-demo)). |

## Why an SPA and a Hono API, not TanStack Start { #why-a-spa-and-a-hono-api-not-tanstack-start }

The plan started with TanStack Start, whose server functions call server code like local functions. They only exist
while the Start server is running. The desktop app serves the interface as static files, without that server, and
would still need a simple HTTP API to reach a Schreibzeug server.

So the interface is a simple SPA (Vite, TanStack Router and Query) and the server a small API that the browser and the
desktop app call in the same way.

Hono is a thin layer over `Bun.serve`: routing, middleware, Zod validation and a typed client (`hc<AppType>`) that
takes its types from the server's routes. This client gives the web app the same end-to-end types that server
functions would.

Replies are also checked at run time against the shared Zod schemas in `packages/files-api`; a schema that does not
fit what the route answers is already a type error. The relay for collaboration runs in the same process on Hono's
WebSocket upgrade, so the access checks for files and editing sessions are in one place.

## The web app { #the-web-app }

Routes are defined in code (`src/router.tsx`): `/login` signs in or creates an account; every other page but the two
links below needs a session ([Accounts](accounts.md)).

`/` and `/folders/:id` list a folder, `/recent`, `/shared` (what others have shared, [Sharing](accounts.md#sharing))
and `/trash` the other views, `/settings` the interface language, the storage the files take up, and the access tokens
for MCP clients ([Files](files.md#storage), [MCP server](mcp.md); in local mode only the language), `/invite/:token` a
link that someone shared (readable before signing in), `/sign/:token` a link to sign a PDF, for someone without an
account ([PDFs](pdf.md#signatures-from-others)), `/open?url=…&name=…` a file that another app hands over
([Files](files.md#opening-a-file-from-another-app)), `/edit/:id` opens a file in its editor in the whole window
(`src/editor/`: the word view for .docx, the sheet view for .xlsx, the slide view for .pptx, the PDF view for .pdf,
the text view for .md and .txt, which share the header with the editable name, the menu bar, status, versions,
download and save).

Reads go through TanStack Query with the keys in `src/api/files.ts`; every write refreshes all keys under `files`. The
editor page first joins the file's editing session (`src/editor/use-session-file.ts`) and opens the version the
session started from, so refreshing the lists after a save doesn't reopen the document.

A text file has no session: its page loads the latest version and saves the whole file over it
(`src/editor/text-page.tsx`, [Markdown and text files](text.md#saving)).

In development, `bun run dev` prepares the engine if needed, starts the server and serves the app on port 5173, which
forwards `/api`, with WebSockets, and `/mcp` to the server (`SCHREIBZEUG_API_URL`, default `http://localhost:3000`).

The E2E run starts its own server on an empty database (`e2e/server.ts`, port 3100) and the app on port 5174; next to
them the desktop app's local server with its own app (`e2e/local-server.ts`), a stand-in for Kontext with a server
that signs in through it (`e2e/fake-kontext.ts`, `e2e/kontext-server.ts`), and a stand-in for an archive that hands
over files by link and accepts filed documents (`e2e/fake-archive.ts`; `e2e/playwright.config.ts`).

The dev server sends the server's Content-Security-Policy ([Hardening](server-setup.md#hardening),
`apps/web/csp-plugin.ts`), and the E2E run fails on anything it refuses (`e2e/csp-reports.ts`). Without Playwright's
own browser download you can use an installed Chromium: `PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome bun run test:e2e`.

## Interface texts { #interface-texts }

The interface speaks German and English. Its texts are in `apps/web/messages/de.json` and `apps/web/messages/en.json`
(the [inlang message format](https://inlang.com/m/reootnfj/plugin-inlang-messageFormat));
[Paraglide JS](https://paraglidejs.com) compiles them into one typed function per message in `apps/web/src/paraglide`
(generated, not committed): the code calls `m.share_dialog_title()` or `m.folder_page_deleted({ name })`, and a
missing message or a missing placeholder is a type error.

The Vite plugin compiles on `dev` and `build`; `bun run i18n` does it on its own, and `typecheck` and `test` run it
first.

`apps/web/project.inlang` holds the project: German is the base language, the format plugin comes from `node_modules`
(not from a CDN, so the build works offline), and `paraglide.config.js` sets how the language is chosen: the one
chosen under **Settings → Language** (localStorage `schreibzeug.locale`), otherwise the browser's, otherwise German.
Switching reloads the page.

A key starts with the file that uses it (`word_menus_undo` in `word-menus.ts`); a few texts that many files share are
`common_*`. Keyboard shortcuts are written with English key names and shown in the interface language
(`apps/web/src/lib/keys.ts`: `keys("Ctrl+Z")` is “Strg+Z” in German).

`packages/editor-core` stays without Paraglide: the texts the engine draws itself and the screen reader's words come
as data from the app.

The server answers in German and names each expected error with a `code` (`API_MESSAGES` in `packages/files-api`, the
refusals of `packages/pdf-sign`); `apps/web/src/api/errors.ts` says every code in the interface's language
(`errors_*`), and an error without a code, or with one the app does not know, in the server's words.

`draftProblems` in `packages/einvoice` does the same for what an e-invoice lacks: a `code` with its values, and the
text in German for the agent tools. `apps/web/src/editor/e-invoice-words.ts` has the interface's words, also for the
units.

The app sends its language as `Accept-Language`, so the server names a copy “(Copy)” in English. Words read from
documents stay German, whatever the interface says (an invoice's “Rechnungsnummer”), as does what the agent tools say.

Not translated yet: the checks the server shares with the app (names in `packages/files-api`, which a request that
fails its schema also answers with, what `packages/pdf-sign` finds when it checks a signature), Better Auth's refusal
of a sign-up without an invitation (`apps/server/src/auth/auth.ts`), and the names of the built-in templates
(`packages/ooxml`), which are German documents.

`apps/web/i18n.test.ts` makes sure in `bun run test` that it stays that way, and with it in the CI: both languages
carry the same messages with the same placeholders, none is empty, every message is used, and no text is in the code.

This last check (`apps/web/i18n-check.ts`) finds JSX text, the attributes and fields that contain labels
(`aria-label`, `title`, `placeholder`, `label`, …), and string literals with German letters or words; a literal that
is data and not text carries an `// i18n-ignore` comment that says why. `bun apps/web/i18n-check.ts [file …]` lists
what it finds.

Unit tests read the German texts (`apps/web/vitest.setup.ts`), the E2E specs run in a German browser
(`locale: "de-DE"` in `e2e/playwright.config.ts`).

## Screenshots { #screenshots }

`docs/screenshots` contains the images for the README and the documentation, light and dark. They are taken by
`e2e/screenshots.shot.ts` (`bun run screenshots`), in the CI by **Update screenshots**, which commits the changed
images.

`bun run screenshots` runs twice, each on a fresh server: the English app, then the German one (`SCREENSHOT_LANG=de`).
The second run keeps only what `docs/de/*.md` links to as `screenshots/de/<name>.png`.

It runs after each successful release if something that shapes the look (`apps/web`, `packages`, `engine`,
`test-files`, the screenshot and fidelity specs) changed since the last images, and by hand with **Actions → Update
screenshots** in between.

The run fills the server with the same folders, the letter from `test-files/angebot.docx` and the form from
`test-files/formular.pdf`, fixes their dates in the database and the browser's clock, and ships Geist as the interface
font, so an unchanged page gives an unchanged image.

## Format fidelity { #format-fidelity }

`test-files/fidelity` contains real .docx, .xlsx and .pptx files from LibreOffice's test suite (MPL-2.0), one per
area: in documents tables, lists, footnotes, headers, images, text boxes, columns, a table of contents, comments,
charts and shapes; in spreadsheets borders, formats, theme colors, filters, charts, color scales and data bars; in
presentations shapes, bullets, themes, table styles, groups and SmartArt (`test-files/README.md`).

`e2e/formats.fidelity.ts` opens each of them and compares the first screen with its reference image in
`test-files/fidelity/screenshots`; then it saves the file unchanged, opens the saved version and compares again, so a
round trip through the engine and x2t must not change how a document looks.

The references are taken in the CI by **Update screenshots** (`bun run fidelity:update`); the CI checks them on every
push as part of `bun run test:e2e`, which runs them in eight shards at the same time. An engine update only passes if
they stay the same.

## How the parts work inside { #how-the-parts-work-inside }

The detailed notes for developers live in the repository, under
[`docs/internals`](https://github.com/Speicherstadt/schreibzeug/tree/main/docs/internals). They open on GitHub.

- **Engine:** [loading and saving](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md), [commands and input](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-interface.md), [text documents](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-documents.md), [images](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-images.md), [sheets and slides](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-sheets.md).
- **Working together:** [relay protocol](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-protocol.md), [editing together](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-editing.md), [saving and reconnecting](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-saving.md).
- **PDF:** [editor](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-editor.md), [signatures](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-signatures.md), [several people in one PDF](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-together.md).
- **Server:** [files and versions](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md), [accounts](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accounts-internals.md), [MCP server](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md), [Kontext](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/kontext-internals.md).
- **Editors and apps:** [e-invoice rules](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/e-invoice-internals.md), [text editor](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/text-internals.md), [desktop app](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/desktop-internals.md), [accessibility](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accessibility-internals.md).
