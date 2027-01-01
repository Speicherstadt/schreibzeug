---
title: "Connect Claude and other AI assistants"
description: >-
  Let Claude Code or another MCP client find, read, create and edit your files, with your permissions
  and an access token you can revoke.
---

# MCP server { #mcp-server }

An AI assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io), such as
Claude Code, can find, read, create and edit your files. It acts with **your** permissions.

## Connect Claude Code { #connecting }

1. In the app, open **Settings → Access tokens**.
2. Name the token, choose its scope and lifetime, and create it.
3. Copy the command shown with it. The token is shown only once.

```sh
claude mcp add --transport http schreibzeug https://<server>/mcp --header "Authorization: Bearer sz_…"
```

## Choose what it may do { #access-tokens }

| Scope | What the assistant may do |
|---|---|
| **Read only** | Find and read files. It does not see the writing tools. |
| **Read and write** | Whatever you may do. |

A token lasts 30, 90 or 365 days, or without end. You can revoke it in the settings. A **Read only** token also cannot
see share links, signature links or the log of a signature request.

!!! warning "Documents can carry instructions"
    A document someone shared with you can contain text asking the assistant to share your files. Over
    `/mcp` Schreibzeug cannot ask you back: your client's approval of the call is the safeguard. Check
    every `share` and `create_link` before you allow it.

## What it can do { #tools }

- **Find and organize:** list, search, create folders, rename, move, copy, trash and restore; list and restore versions.
- **Read:** .docx, .xlsx, .pptx, text files, and PDFs with form fields, signatures and e-invoices.
- **OpenDocument:** only the outline of an open document can be read.
- **Older formats:** open them in Schreibzeug first, which makes a .docx, .xlsx or .pptx copy.
- **Not readable:** scans without recognized text, very large Office files.
- **Create:** documents from Markdown, spreadsheets, presentations, files from templates, e-invoice XML.
- **Share** with accounts or by link.
- **Upload** small files from the conversation, up to 1 MB.
- **Add to stored files:** append rows to a spreadsheet, write a text file.
- **Edit an open document:** replace and insert text in text documents, set cells in spreadsheets, export as PDF.
- **Not editable:** presentations (outline and export only) and PDFs.

Every change to a file is a new version you can undo under **Versions**; deleting only moves to the
trash. The full list is under [Tools](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#tools).

## Edit a document you have open { #editing-in-the-open-tab }

Replacing text, inserting content, setting cells and exporting need the document **open in a browser tab**. The first change asks you there,
once per document and tab; **Pause** stops the assistant at any time. You see the changes, can undo them,
and people editing along get them too.

The tab must stay signed in as you. A change can take up to two minutes, and replacing skips text someone else
is editing.

!!! warning "Do not let it repeat an unsaved change"
    If the tool says the change is in the document but not saved, the editor saves it as soon as it can.
    Repeating would insert it twice.

If the tool says the outcome is open, have the assistant check with `outline` before repeating anything.

## Files on your own computer { #on-this-computer }

The [desktop app](desktop.md) offers `/mcp` for its folder, without a token, only to programs on your
computer. It picks a new port at every start, so a client set up with that address stops working after a
restart. For a fixed port, start the local server by hand (needs a copy of the source code and Bun):

```sh
SCHREIBZEUG_LOCAL_ROOT=~/Dokumente PORT=3300 \
  bun run --filter @schreibzeug/local start
claude mcp add --transport http schreibzeug-lokal http://127.0.0.1:3300/mcp
```

Sharing, links, versions, trash, search and editing an open document work only on a server.

How it works inside: [MCP server internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md).
