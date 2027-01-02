<div align="center">

<h1>Schreibzeug: the self-hosted, open-source alternative to Google Docs and Microsoft Office</h1>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.png">
  <img src="docs/screenshots/editor-light.png" alt="Schreibzeug, a self-hosted Word editor in the browser: a .docx document with a toolbar for paragraph style, font, size, bold, italic, colors, lists and alignment" width="900">
</picture>

**Edit Word, Excel and PowerPoint files – .docx, .xlsx, .pptx and PDF**<br>
Together in real time, in the browser or as a desktop app. No document server and no tracking. Made in Europe.

![Status: Beta](https://img.shields.io/badge/Status-Beta-orange)
[![CI](https://github.com/Speicherstadt/schreibzeug/actions/workflows/ci.yml/badge.svg)](https://github.com/Speicherstadt/schreibzeug/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Speicherstadt/schreibzeug?logo=github&label=release)](https://github.com/Speicherstadt/schreibzeug/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue)](LICENSE)
[![Docs](https://img.shields.io/badge/Docs-schreibzeug.app-4f46e5?logo=astro&logoColor=white)](https://schreibzeug.app/)
[![Docker Pulls](https://img.shields.io/docker/pulls/tristanteu/schreibzeug?logo=docker&logoColor=white)](https://hub.docker.com/r/tristanteu/schreibzeug)

[Why?](#why-schreibzeug) •
[Features](#features) •
[Quick start](#quick-start) •
[FAQ](#faq) •
[Documentation](https://schreibzeug.app/) •
[Development](#development)

🖱️ **[Try the demo](https://schreibzeug.app/demo/)**: with sample files, in the browser, nothing to install •
🖼️ **[Tour in pictures](https://schreibzeug.app/)**

<sub>🇩🇪 Schreibzeug ist die selbst gehostete Open-Source-Alternative zu Google Docs und Microsoft Office: Word-, Excel-, PowerPoint- und PDF-Dateien gemeinsam im Browser oder als Desktop-App bearbeiten, ohne Dokumentenserver, DSGVO-freundlich und ohne Kosten pro Kopf.</sub>

</div>

> [!WARNING]
> **Beta:** Schreibzeug is still under heavy development. Make a backup before every update
> ([Backups](https://schreibzeug.app/installation.html#backups)).

## Why Schreibzeug?

*Schreibzeug* is German for “writing things”. Cloud office suites keep your documents on someone else's servers and charge per user.
Self-hosted office suites usually need their own document server next to Nextcloud.
Schreibzeug is one small server with its own interface and its own file management.

**Who is it for?** For anyone who wants the compatibility of a mature office engine with an interface like
today's web apps, on their own server.

- **Digital sovereignty (GDPR)**: Your documents live on your server, or with the
  desktop app on your own computer. No US provider in between, so no access through the
  US CLOUD Act; no third-party document server, no telemetry, and open source, so nobody can
  take it away from you.
- **Real Office files**: A .docx stays a .docx, an .xlsx an .xlsx, an .odt an
  .odt – Word, Excel and LibreOffice open them as before. The engine is Euro-Office, the
  open-source fork of ONLYOFFICE; tables, track changes, comments, charts and
  pivot tables arrive intact.
- **Together in real time**: Several people in the same file, with live comments, the others'
  names above their cursors and who else is in the file at the top, without a document server.
- **AI, if you want it**: Claude Code and other assistants find, read and write your
  files with your permissions; changes to an open document need your approval and
  can be undone.
- **Easy to run**: one container with an SQLite database and a data folder; back up the
  folder and you have backed up everything.

## Features

Briefly per area; the details are on the linked page of the [documentation](https://schreibzeug.app/).

| Area | What Schreibzeug can do |
|---|---|
| 📝 [Documents](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-documents.md#mail-merge) (.docx) | **Comments and track changes**, headers and footers and a table of contents, spell check in German and English, templates, **mail merge**, **e-invoices** (ZUGFeRD), PDF and PDF/A |
| 📊 [Spreadsheets](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-sheets.md#spreadsheets) (.xlsx) | Formulas, number formats, sorting and filters, frozen rows, **charts**, **pivot tables**, drop-down lists, conditional formatting, CSV |
| 📽️ [Presentations](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine-sheets.md#presentations) (.pptx) | Slide layouts, shapes, themes, transitions, speaker notes and a **slide show** |
| 📄 [PDFs](https://schreibzeug.app/pdf.html) | **Fill in and sign forms**, by hand or **digitally** with your certificate, also one person after another (not qualified), **request signatures** from people without an account through links of their own, **sent by email** if the server has a mail server, or **on your own device**, signed by the server so that a later change shows, with an audit report at the end, notes and highlighting, **redaction**, insert and remove pages, **text recognition (OCR)** for scans |
| 🧾 [E-invoices](https://schreibzeug.app/e-invoice.html) | **ZUGFeRD invoices** straight from an invoice document; e-invoices in PDFs are read and displayed |
| 🗒️ [Markdown & text](https://schreibzeug.app/text.html) (.md, .txt) | A **live view** in which the text stays Markdown, or source and preview side by side; character encoding and line endings stay byte for byte |
| 📁 [Files & teamwork](https://schreibzeug.app/files.html) | Folders, uploads, sorting, copying and downloading from the list, **selecting several** to move, download or delete them, **search by name**, recently opened files and a trash to empty, **versions** to restore, **sharing** with accounts or by link, **together in real time** with cursors, opening a copy of a file that **another app** hands over by link, **saving to an archive** as PDF/A |
| 🤖 [AI & Kontext](https://schreibzeug.app/mcp.html) | **MCP server** for Claude Code and other MCP clients, with your permissions and asking first before it changes an open document; **sign-in through [Kontext](https://github.com/Speicherstadt/kontext)** and Schreibzeug as its documents module |
| 🖥️ [Desktop app](https://schreibzeug.app/desktop.html) | **Windows, macOS and Linux** (Tauri): the files in your Documents folder with no server at all, opened by double-clicking an Office file, or a window onto a Schreibzeug server (not signed yet) |

Also: the interface in [German or English](https://schreibzeug.app/architecture.html#interface-texts),
as the browser asks or as chosen in the settings;
[changing your password](https://schreibzeug.app/accounts.html#changing-the-password) in the settings, which signs out
your other devices; [managing accounts](https://schreibzeug.app/accounts.html#managing-accounts) for admins: lock,
pass on the admin role, a link to reset a password, delete an account and transfer its files;
[accessibility](https://schreibzeug.app/accessibility.html): menus and toolbars by keyboard,
screen reader support in documents, spreadsheets and presentations (only when switched on, Ctrl+Alt+Z),
automatically checked against WCAG 2.2 AA.

## Screenshots

<table>
  <tr>
    <td width="50%"><a href="docs/screenshots/files-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/files-dark.png"><img src="docs/screenshots/files-light.png" alt="File view of Schreibzeug: folders, Word documents, a spreadsheet and a presentation with last change and size, buttons for new folder, new file and upload"></picture></a><br><sub><b>Files</b>: folders and files with last change and size</sub></td>
    <td width="50%"><a href="docs/screenshots/spreadsheet-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/spreadsheet-dark.png"><img src="docs/screenshots/spreadsheet-light.png" alt="Self-hosted spreadsheet editor for .xlsx files in the browser: toolbar, formula bar and grid with sheet tabs"></picture></a><br><sub><b>Spreadsheet</b>: .xlsx with formula bar and sheet tabs</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/screenshots/presentation-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/presentation-dark.png"><img src="docs/screenshots/presentation-light.png" alt="Presentation editor for .pptx files: slide list on the left, the title slide of a talk and the toolbar above"></picture></a><br><sub><b>Presentation</b>: slide list, slide and toolbar</sub></td>
    <td width="50%"><a href="docs/screenshots/pdf-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pdf-dark.png"><img src="docs/screenshots/pdf-light.png" alt="PDF editor in the browser: tools for highlighting, drawing, notes, signature and redaction next to a filled-in order form"></picture></a><br><sub><b>PDF</b>: fill in a form, sign, redact</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/screenshots/comments-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/comments-dark.png"><img src="docs/screenshots/comments-light.png" alt="A comment next to a Word document in Schreibzeug, with the box to reply"></picture></a><br><sub><b>Comments</b>: next to the document, with replies</sub></td>
    <td width="50%"><a href="docs/screenshots/share-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/share-dark.png"><img src="docs/screenshots/share-light.png" alt="Sharing a folder with another account or by link, for editing or viewing"></picture></a><br><sub><b>Sharing</b>: with an account or by link, for editing or viewing</sub></td>
  </tr>
</table>

## Schreibzeug and the alternatives

| | What it is | What Schreibzeug does differently |
|---|---|---|
| [ONLYOFFICE Docs](https://github.com/ONLYOFFICE/DocumentServer) / [Euro-Office](https://github.com/Euro-Office) | Office engine for working together with an interface like Microsoft Office, usually embedded in Nextcloud | The same engine, a new interface, its own file management, no document server |
| [Collabora Online](https://github.com/CollaboraOnline/online) | LibreOffice in the browser, with OpenDocument as the default format | Microsoft formats (.docx, .xlsx, .pptx) as the default format |
| [CryptPad](https://github.com/cryptpad/cryptpad) | End-to-end encrypted suite for working together | Files stay plain .docx, .xlsx and .pptx on your storage |
| Microsoft 365 and others | Office suites in the cloud | Self-hosted, open source, no price per user |

## Quick start

Schreibzeug runs as two containers: the app (`tristanteu/schreibzeug`, amd64 and arm64) with an SQLite database and a
data folder, and Caddy for HTTPS. You need a Linux server or VPS with Docker or Podman; a home server works
too. With no server at all, there is the desktop app for Windows, macOS and Linux.

No server of your own or no IT of your own? Schreibzeug is available [hosted on request](https://schreibzeug.app/hosted.html) or through an IT service provider from the [partner program](https://speicherstadt.org/partner/).

Pick the way that suits you:

- **Docker Compose:** With a domain that points to the server and ports 80 and 443 open: clone the repository,
  fill in `deploy/.env` (domain, email for Let's Encrypt, version) and start Schreibzeug, for now only on the
  server itself. You create the first account through an SSH tunnel before anyone else can reach the server; only
  then does Caddy start and fetch the HTTPS certificate. The commands are under
  [With Docker Compose](https://schreibzeug.app/installation.html#with-docker-compose).
- **Just try it on your own computer:**
  `docker run -d -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data tristanteu/schreibzeug`, then http://localhost:3000.
- **With [Kontext](https://github.com/Speicherstadt/kontext):** Schreibzeug needs no installation of its own, it comes
  with Kontext as its documents.
- **Desktop app:** The installers for Windows, macOS and Linux are attached to every
  [release](https://github.com/Speicherstadt/schreibzeug/releases), see [Desktop app](https://schreibzeug.app/desktop.html).
- **By an agent:** Give Claude Code or another coding agent this repository and SSH access to your
  server and say: “Set up Schreibzeug on my server, following the [installation guide](https://schreibzeug.app/installation.html).”

Then open `https://<your domain>`. More accounts come through share links or, with
`SCHREIBZEUG_OPEN_SIGNUP=true` in `deploy/.env`, from anyone. Settings, your own reverse proxy, backups and
updates are in the [installation guide](https://schreibzeug.app/installation.html).
In Chrome, Edge or Safari, people can install it from there as an app with a window of its own
([Install as an app](https://schreibzeug.app/installation.html#install-as-an-app)).

## FAQ

<details>
<summary><b>Does it need an ONLYOFFICE Document Server or Nextcloud?</b></summary>

No. The Euro-Office engine runs in the browser, the Schreibzeug server stores the files and
passes the changes on; there is nothing else to install. How that works is described under [Engine](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md).
</details>

<details>
<summary><b>Can I use Schreibzeug offline, without a server?</b></summary>

Yes, with the desktop app for Windows, macOS and Linux: it opens the files in your
Documents folder directly. See [Desktop app](https://schreibzeug.app/desktop.html).
</details>

<details>
<summary><b>Can Claude or other AI assistants edit my documents?</b></summary>

Yes, through the built-in MCP server and a personal access token that you create in the
settings. A token can be limited to “Read only”; changes to an
open document need your approval and can be undone. See [MCP server](https://schreibzeug.app/mcp.html).
</details>

<details>
<summary><b>Can I create e-invoices with ZUGFeRD or XRechnung?</b></summary>

ZUGFeRD yes: an invoice from the text editor becomes a ZUGFeRD PDF/A-3 with Factur-X XML (EN 16931).
XRechnung is read and displayed, but not created yet. See [E-invoices](https://schreibzeug.app/e-invoice.html).
</details>

<details>
<summary><b>Is it secure?</b></summary>

Check for yourself, the code is open: have your agent run Cloudflare's [Security Audit Skill](https://github.com/cloudflare/security-audit-skill) or
Claude Code's `/security-review` over this repository.
Report or fix security vulnerabilities as described in [SECURITY.md](SECURITY.md).
</details>

## Documentation

Everything in detail, with search: **[schreibzeug.app](https://schreibzeug.app/)**. To get started,
[every feature in detail](https://schreibzeug.app/overview.html) and [accounts and sharing](https://schreibzeug.app/accounts.html),
for background [editing together](https://schreibzeug.app/collaboration.html), and for the releases the
[changelog](CHANGELOG.md), with the steps an update needs.

## Development

[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Bun](https://img.shields.io/badge/Bun-000000?logo=bun&logoColor=white)](https://bun.sh)
[![Hono](https://img.shields.io/badge/Hono-e36002?logo=hono&logoColor=white)](https://hono.dev)
[![React](https://img.shields.io/badge/React-149eca?logo=react&logoColor=white)](https://react.dev)
[![TanStack](https://img.shields.io/badge/TanStack-Router%20%7C%20Query-ff4154?logo=reactquery&logoColor=white)](https://tanstack.com)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06b6d4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Vite](https://img.shields.io/badge/Vite-646cff?logo=vite&logoColor=white)](https://vite.dev)
[![SQLite](https://img.shields.io/badge/SQLite-Drizzle-003b57?logo=sqlite&logoColor=white)](https://orm.drizzle.team)
[![Tauri](https://img.shields.io/badge/Tauri-24c8db?logo=tauri&logoColor=white)](https://tauri.app)

Needs [Bun](https://bun.sh) 1.4 or newer, and Linux x86_64 to prepare the engine; the database is an SQLite file.

```bash
git clone https://github.com/Speicherstadt/schreibzeug && cd schreibzeug
bun install
bun run dev              # http://localhost:5173, with the API on http://localhost:3000
```

A React SPA with TanStack Router and Query, Tailwind and components in the style of shadcn; Euro-Office
`sdkjs` as the engine; a Bun server with Hono, Drizzle and SQLite; Tauri 3 (alpha) for the desktop app.
Checks and tests: [Development](https://schreibzeug.app/development.html), how it fits together:
[Architecture](https://schreibzeug.app/architecture.html).

| Package | Contents |
|---|---|
| `apps/web` | The React interface: file pages, editor page, typed API client, the demo without a server |
| `apps/server` | Files API on Bun with Hono, Drizzle and SQLite, accounts, the relay for collaboration |
| `apps/local` | The local server of the desktop app: the same files API over a folder on the computer, without accounts |
| `apps/desktop` | The desktop app (Tauri) for Windows, macOS and Linux |
| `packages/editor-core` | The only code that calls `sdkjs`: loads the engine, opens and saves files, no framework |
| `packages/text-editor` | The editor for Markdown and plain text files on CodeMirror 6 |
| `packages/files-api` | The contract between server and clients: Zod schemas for names, nodes, versions and errors |
| `packages/mcp` | The tools of the MCP server: find, read, manage and create files |
| `packages/einvoice` | E-invoices: read invoice XML in ZUGFeRD and Factur-X PDFs, write Factur-X XML and ZUGFeRD PDF/A-3 |
| `packages/pdf-ocr` | Searchable scans: recognized text, invisible, over pages without text |
| `packages/pdf-sign` | Digital signatures in PDFs with a PKCS#12 certificate, appended as incremental updates, verifying existing signatures, a drawn signature put into fields, pages of text for the audit report (with Liberation Sans, OFL 1.1) |
| `packages/ooxml` | Build minimal Office Open XML packages (.docx, .xlsx, .pptx) and read their text, sheets and slides |

## Contributing

Bugs and ideas are welcome as an issue, with the [bug report form](https://github.com/Speicherstadt/schreibzeug/issues/new?template=bug_report.yml); pull requests are just as welcome. For a display or compatibility bug, please
attach a file that shows it (or a small one that reproduces it), and say which
program created it. Schreibzeug is a German project: issues and pull requests are in German; issues in English are welcome too. Before a pull request, please
run `bun run lint && bun run typecheck && bun run test`; the checks, conventions and how
contributions are licensed are in [CONTRIBUTING.md](CONTRIBUTING.md).
Please never report security vulnerabilities as an issue ([SECURITY.md](SECURITY.md)).

---

<div align="center">

⭐ **Like Schreibzeug?** A [star on GitHub](https://github.com/Speicherstadt/schreibzeug) helps others find it.

[Report a bug](https://github.com/Speicherstadt/schreibzeug/issues/new?template=bug_report.yml) &nbsp;·&nbsp; [Suggest a feature](https://github.com/Speicherstadt/schreibzeug/issues/new?template=feature_request.yml)

More open-source apps for your own server, for example for mail, accounting, a document archive and more: **[speicherstadt.org](https://speicherstadt.org)**

<sub>License: <a href="LICENSE">AGPL-3.0</a> · © Tristan Teufel and contributors · Mirror: <a href="https://git.speicherstadt.org/speicherstadt/schreibzeug">git.speicherstadt.org</a><br>
Anyone who passes on a modified version or runs it for others must offer its source code under the AGPL.<br>
For IT service providers and hosts: <a href="https://speicherstadt.org/partner/">Partner program</a>.<br>
Schreibzeug builds on the open-source engine Euro-Office and is not affiliated with Euro-Office, ONLYOFFICE, Collabora, CryptPad, Microsoft or Google; the names are trademarks of their owners.</sub>

</div>
