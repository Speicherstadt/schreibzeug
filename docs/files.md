---
title: "Manage files, versions and trash"
description: >-
  Folders, uploads and search in Schreibzeug, restoring an older version, emptying the trash,
  starting from templates and saving to an archive.
---

# Files and versions { #files }

Your files live in folders on the server, or in a folder on your computer with the
[desktop app](desktop.md). There, without a server, you have no versions, trash page, sharing or search.

**Jump to:** [restore a version](#versions) · [trash](#trash) · [templates](#templates) ·
[search](#search) · [archive](#saving-to-an-archive)

## Work with your files { #file-list }

- **Create** a document, spreadsheet, presentation or note with *New*, or upload files.
- **Sort** by clicking *Name*, *Modified* or *Size*. Folders stay on top, and each list remembers its order.
- **More actions** are in the “…” menu of a row: download, make a copy, rename, move, versions, move to the trash.
  A right click on the row opens it too, for that row alone.
- **Several at once:** [select them](#selection), or drag them onto a folder.
- **A copy** goes into your own files if you may not add to the folder.
- **Offline,** actions fail at once and are not sent later.
- **Uploads** go on while you look at another folder or work in a file, but not once the tab or window is closed; it
  asks first. They are limited to 512 MB unless the server [sets another size](installation.md#settings-server).
- **Share** is a button of its own for the owner ([Sharing](accounts.md#sharing)).

Names are unique per folder, regardless of upper and lower case. They may not contain `/ \ : * ? " < > |`.

If uploading, moving, deleting, copying, downloading, renaming or creating something fails after you have gone to
another folder, the message shows there.
If a request got no answer, the message says that it **may have worked**, and the list reloads.
Messages lie at the top of the page and move no row. One about a failure stays until you close it, the next
action works or you open another folder.

## Move, download or delete several at once { #selection }

1. In a folder, tick the boxes in front of the rows. **Shift** and a click selects everything in between,
   **Ctrl+A** the whole folder and **Escape** nothing, once you are in the list. On a phone, a long press on a row selects it too.
2. Choose **Move**, **Download** or **Move to the trash** in the bar above the list.

If some of them fail, for example because a name is taken, the message names them and why. The others are done.

- **Move**, **trash** and dragging work for your own files and folders.
- **Download** saves each file on its own; your browser may ask whether it may save several. Folders are left out.
- **Dragging** a selected row takes the whole selection along. Drop it on a folder in the list or in the path
  above it. A folder that does not take it shows a red dashed frame. On touch screens, use *Move* instead.

## Restore an older version { #versions }

Every save is a new version.

1. Open the “…” menu of the file and choose **Versions**.
2. **View** shows one read-only. **Restore** makes it the newest version again.

**Keep version** protects a version from being removed. Without it, old versions are thinned out:

| Age | What stays |
|---|---|
| up to one day | every version |
| up to 30 days | the newest per hour |
| up to one year | the newest per day |
| older | the newest per week |

The newest version always stays, as does every version saved to an archive. To keep all versions, set
`SCHREIBZEUG_VERSIONS=all` ([Settings](installation.md#settings)). There is no comparison of two versions.

??? note "Who saved a version"
    The dialog names who saved each one, also through an access token. If that person can no longer open
    the file, it says **Someone without access**; for a deleted account, **Deleted account**.

## Trash { #trash }

Files and folders you delete go to the trash. Restoring brings back a folder with everything that went
with it. It fails if the old folder is in the trash itself or the name is taken again.

!!! warning "Deleting for good cannot be undone"
    **Delete for good** and **Empty trash** remove the files with all versions, shares and signature
    requests. Only a [backup](backups.md) still holds them. A signed PDF, and an
    audit report beside it, are files of their own and stay.

By default nothing is deleted on its own. With `SCHREIBZEUG_TRASH_DAYS` the server deletes what has been
in the trash that long, for every account, without announcing it: **tell your users.**

## Search { #search }

Press `/` or use the field at the top, and type at least two characters. Only **names** are searched,
not the contents. The first 50 hits are shown. It finds your files and what is shared with you.

## Start from a template { #templates }

**New → From template…** offers a letter (DIN 5008), a quote, an invoice with what § 14 UStG requires,
a cost calculation, a project plan and a presentation. Fill in what stands in [square brackets].

**Your own templates** are the documents, spreadsheets and presentations in a folder called “Vorlagen”
at the top level of your files.

## Save to an archive { #saving-to-an-archive }

If your server has an archive such as [Belegt](https://github.com/Speicherstadt/belegt), editors offer
**File → Save to archive…** to everyone who may edit.

It sends the saved version as PDF/A and, if you like, the Office file, and links the new documents. That
version is then never thinned out. Sending it twice creates two documents. Setup:
[Settings](installation.md#settings).

## Open a file from another app { #opening-a-file-from-another-app }

Another app can hand over a file with a link, such as “Öffnen mit Schreibzeug”. You get a **copy** in
your files; the original stays. The server's administrator has to
[allow the other app](files-api.md#opening-a-file-from-another-app).

## Storage space { #storage }

The bottom of the navigation shows how much your files take up, with older versions and trash; the settings
split it up. A shared file counts for its owner.

A notice warns when less than 1 GB, or less than the upload limit, is free on the server.

How it works inside: [files and versions](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md) and the [files API](files-api.md).
