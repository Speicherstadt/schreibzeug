---
description: >-
  Schreibzeug, the self-hosted open-source office for documents, spreadsheets, presentations and
  PDFs: supported browsers, where to start and what it can do.
---

# Schreibzeug { #schreibzeug }

Schreibzeug is a self-hosted, open-source office suite: documents, spreadsheets, presentations
and PDFs, edited together in real time, in the browser or in a desktop app for Windows, macOS
and Linux. It uses the Euro-Office engine (the open-source fork of ONLYOFFICE) without the Document
Server, and it leaves your files what they are: .docx, .xlsx, .pptx, .odt, .ods, .odp and .pdf,
plus Markdown notes and text files (.md, .txt).

The [home page](index.md) offers a tour in pictures for customers and colleagues; the
[demo](https://schreibzeug.app/demo/) runs the editors with sample files in the
browser, without a server ([how](development.md#the-demo)).

![The Schreibzeug editor with a Word document open, the toolbar above the page](screenshots/editor-light.png)

## Browsers { #browsers }

Schreibzeug runs in current desktop versions of these browsers:

| Browser | Engine | Tested |
|---|---|---|
| Chrome, Edge and other Chromium browsers | Chromium | every change, all end-to-end tests |
| Firefox | Gecko | every night, the main flows: open, type, save and open again in every editor, two people on one file, the file pages |
| Safari | WebKit | every night in Playwright's WebKit on Linux, the same main flows |

The desktop app uses the system's engine: WebView2 (Chromium) on Windows, WebKit on macOS, its
own Chromium on Linux ([Desktop app](desktop.md)). The nightly runs are listed under
[Checks](development.md#checks).

## Start here { #start-here }

| | |
|---|---|
| [Installation](installation.md) | run the server with Docker: settings, reverse proxy, backups, updates, troubleshooting |
| [Accounts and sharing](accounts.md) | sign-up, roles, sharing with accounts and by link |
| [Signing in through Kontext](kontext.md) | OpenID Connect, Schreibzeug as “Documents” in Kontext |
| [Desktop app](desktop.md) | files on your computer without a server, or a window to a server |

## Using it { #using-it }

| | |
|---|---|
| [Files and versions](files.md) | folders, uploading, versions, trash, search (API and MCP) and the files API |
| [Collaboration](collaboration.md) | several people in one file, through the server's relay |
| [PDFs](pdf.md) | forms, notes, signatures, OCR, pages, PDF/A |
| [Markdown and text files](text.md) | notes with live preview, kept in their own encoding and with their line endings |
| [E-invoices](e-invoice.md) | ZUGFeRD and Factur-X: reading them and creating them from an invoice |
| [MCP server](mcp.md) | Claude Code and other AI assistants in your files |
| [Accessibility](accessibility.md) | WCAG 2.2 AA as the goal, the menu bar by keyboard, the engine's screen reader support (Ctrl+Alt+Z) |

## How it is built { #how-it-is-built }

| | |
|---|---|
| [Architecture](architecture.md) | the workspaces, the web app, screenshots and format fidelity |
| [The editing engine](engine.md) | how the interface drives `sdkjs`, function by function |
| [Development](development.md) | starting from source, checks, tests, releases |
