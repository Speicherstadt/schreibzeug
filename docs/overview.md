---
title: "Documentation: install, use and develop"
description: >-
  Start here: install Schreibzeug on your server, work with documents, sheets, slides and PDFs, run
  it day to day, or contribute.
---

# Documentation { #schreibzeug }

Schreibzeug is a self-hosted, open-source office for documents, spreadsheets, presentations and PDFs, in
the browser or as a desktop app. Your files stay .docx, .xlsx, .pptx, .odt, .ods, .odp and .pdf, plus
Markdown and text files.

For a tour in pictures see the [home page](index.md), or try the [demo](https://schreibzeug.app/demo/) with
sample files, without a server.

## Set up { #start-here }

| | |
|---|---|
| [Installation](installation.md) | Docker Compose, HTTPS, first account, all settings |
| [Backups and updates](backups.md) | back up, restore, move to a new version |
| [Proxy and certificate](server-setup.md) | your own reverse proxy, hardening, signing certificate |
| [Sign-in with Kontext](kontext.md) | OpenID Connect, Schreibzeug as “Documents” |
| [Desktop app](desktop.md) | files on your computer without a server |
| [Troubleshooting](troubleshooting.md) | sign-in fails, documents do not open |

## Use { #using-it }

| | |
|---|---|
| [Files and versions](files.md) | folders, restore, trash, templates, archive |
| [Working together](collaboration.md) | several people, comments, lost connection |
| [PDFs](pdf.md) | forms, signatures, black out, scans |
| [Accounts and sharing](accounts.md) | share, sign-up, manage accounts |
| [E-invoices](e-invoice.md) | ZUGFeRD from your invoice |
| [AI assistants](mcp.md) | Claude Code and other MCP clients |

Also: [Markdown and text files](text.md), [accessibility](accessibility.md) and
[hosted or with a partner](hosted.md).

## Develop { #how-it-is-built }

| | |
|---|---|
| [Architecture](architecture.md) | how the parts fit together |
| [Development](development.md) | build from source, checks, releases |
| [Contributing](mitwirken.md) | report bugs, pick up a task |

![The Schreibzeug editor with a Word document open, the toolbar above the page](screenshots/editor-light.png)

## Browsers { #browsers }

Current desktop versions of these browsers work:

| Browser | Tested |
|---|---|
| Chrome, Edge and other Chromium browsers | every change, all end-to-end tests |
| Firefox | every night, the main flows in every editor, two people on one file, the file pages |
| Safari | every night in Playwright's WebKit on Linux, the same flows |

The desktop app uses WebView2 on Windows, WebKit on macOS and its own Chromium on Linux.
