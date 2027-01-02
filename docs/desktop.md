---
title: "Desktop app for Windows, macOS and Linux"
description: >-
  Edit the Office files in your Documents folder without account or server, or use the app as a
  window to your Schreibzeug server.
---

# The desktop app { #the-desktop-app }

The desktop app is in **alpha**. Installers are attached to each
[release](https://github.com/Speicherstadt/schreibzeug/releases).

## Install it { #install }

The builds are not signed yet, so your system warns you:

- **Windows:** “Unknown publisher”. Choose “More info” → “Run anyway”.
- **macOS:** try to open the app once, then allow it under *System Settings → Privacy & Security → Open Anyway*.
- **Linux:** packages (AppImage, .deb, .rpm) need no signature. GTK 4.14 or newer is required, as in Ubuntu 24.04 or Debian 13.

## Choose where it works { #how-it-fits-together }

The start page asks once and remembers your choice:

- **On this computer:** the files in your Documents folder or another folder. No account, no network.
- **On a Schreibzeug server:** enter its address. You get the server's web app, updated with the server.

In the ⋮ menu at the bottom left you can switch or choose another folder. If you only want a window to a
server, your browser can [install it as an app](installation.md#install-as-an-app) instead.

## Work with files on your computer { #files-on-this-computer }

!!! warning "No older versions"
    A save overwrites the file, and there is nothing to go back to. Keep your own backup.

- **Files are just files.** New folders, renaming and moving happen on your disk.
- **Hidden files** and Office lock files are not listed.
- **Deleting** moves to your system's trash.
- **Missing here:** sharing, links, search and editing by an AI assistant in an open document.
- **Two windows** on the same file edit it together.
- **Text files** changed by another program are not overwritten: the app asks.

AI assistants can use the folder too: see [MCP on this computer](mcp.md#on-this-computer).

Closing a window, quitting and choosing another folder save what is open first. What you typed last can only be missing
in these cases:

- **Saving fails:** the window asks whether you want to stay or close without saving.
- **Saving takes long:** after ten seconds the window asks, too. If you quit or close the last window, the app does not
  wait for that and ends after about ten seconds.
- **You are signed out of a server with unsaved text in a text file:** the window asks, too. If you stay and sign in
  again, [the text is back](text.md#saving).
- **A window no longer answers:** the app goes on without it, after about ten seconds if it ends, otherwise after 20.
- **macOS:** quit with Cmd+Q. If you quit from the Dock, or the computer shuts down, the app cannot ask.

While files are still being uploaded, the window asks before it closes. If all arrive meanwhile, it closes by itself; if
one fails, it says so. It also asks if something else failed that no list has shown you yet.

If your computer refuses something, the app says why, and your files stay as they are:

- **The folder is read-only**, or you may not write to it: nothing in it can be saved, created, renamed or copied. To keep
  what you typed, download a copy. If you delete something there, the app only says that it did not work.
- **You may not read a folder or a file:** it says so when you open it. Recent files leave out what is in such a folder.
- **A file is locked:** on Windows it is read-only or another program has it open, on macOS it is locked in the Finder.
  Close or unlock it there and save again. On Linux, a read-only file in a folder you may write to is replaced.
- **The drive is full:** free some space and save again.

Downloads go to your Downloads folder and overwrite nothing. The app speaks German or English after your system
and does not update itself: install a new release yourself. It switches off Chromium's own calls to Google.

## Open files by double-click { #opening-a-file }

The app offers itself for .docx, .doc, .rtf, .odt, .xlsx, .xls, .csv, .ods, .pptx, .ppt, .odp, .pdf, .md
and .txt. It appears under “Open with” and does not replace Word or LibreOffice unless you set it as
default.

The app shows the file's folder and remembers it, like a folder you chose yourself.

On Windows and Linux, a file opened while the app runs starts a second app.

??? note "macOS says “Operation not permitted”"
    This happens with a protected folder, such as an attachment opened from Mail. Save the file somewhere
    else first.

How it is built and packaged: [desktop app internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/desktop-internals.md).
