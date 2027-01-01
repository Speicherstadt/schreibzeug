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

<div class="grid cards" markdown>

- :material-server-outline:{ .lg .middle } **[Installation](installation.md)**

    ---

    Docker Compose, HTTPS, first account · [Hosted or with a partner](hosted.md)

- :material-database-outline:{ .lg .middle } **[Backups and updates](backups.md)**

    ---

    Back up, restore, move to a new version

- :material-shield-check-outline:{ .lg .middle } **[Proxy and certificate](server-setup.md)**

    ---

    Your own reverse proxy, hardening, signing certificate

- :material-login:{ .lg .middle } **[Sign-in with Kontext](kontext.md)**

    ---

    OpenID Connect, Schreibzeug as “Documents”

- :material-monitor:{ .lg .middle } **[Desktop app](desktop.md)**

    ---

    Files on your computer, without a server

- :material-lifebuoy:{ .lg .middle } **[Troubleshooting](troubleshooting.md)**

    ---

    Sign-in fails, documents do not open

</div>

## Use { #using-it }

<div class="grid cards" markdown>

- :material-file-word-outline:{ .lg .middle } **[Documents, sheets and slides](editors.md)**

    ---

    Formats, mail merge, charts, slide show, printing

- :material-file-document-outline:{ .lg .middle } **[Files and versions](files.md)**

    ---

    Folders, restore, trash, templates, archive

- :material-account-group-outline:{ .lg .middle } **[Working together](collaboration.md)**

    ---

    Several people, comments, lost connection

- :material-file-certificate-outline:{ .lg .middle } **[PDFs](pdf.md)**

    ---

    Forms, signatures, black out, scans

- :material-language-markdown-outline:{ .lg .middle } **[Markdown and text files](text.md)**

    ---

    Write Markdown, keep the file as it is

- :material-receipt-text-outline:{ .lg .middle } **[E-invoices](e-invoice.md)**

    ---

    ZUGFeRD from your invoice

</div>

### Accounts, assistants and access { #accounts-and-help }

<div class="grid cards" markdown>

- :material-key-outline:{ .lg .middle } **[Accounts and sharing](accounts.md)**

    ---

    Share, sign-up, manage accounts

- :material-robot-outline:{ .lg .middle } **[AI assistants](mcp.md)**

    ---

    Claude Code and other MCP clients

- :material-human:{ .lg .middle } **[Accessibility](accessibility.md)**

    ---

    Keyboard, screen reader, high contrast

</div>

## Develop { #how-it-is-built }

<div class="grid cards" markdown>

- :material-sitemap-outline:{ .lg .middle } **[Architecture](architecture.md)**

    ---

    How the parts fit together · [Files API](files-api.md)

- :material-code-tags:{ .lg .middle } **[Development](development.md)**

    ---

    Build from source, checks, releases

- :material-source-pull:{ .lg .middle } **[Contributing](mitwirken.md)**

    ---

    Report bugs, pick up a task

</div>

## Browsers { #browsers }

Current desktop versions of these browsers work:

| Browser | Tested |
|---|---|
| Chrome, Edge and other Chromium browsers | every change, all end-to-end tests |
| Firefox | every night, the main flows in every editor, two people on one file, the file pages |
| Safari | every night in Playwright's WebKit on Linux, the same flows |

The desktop app uses WebView2 on Windows, WebKit on macOS and its own Chromium on Linux.
