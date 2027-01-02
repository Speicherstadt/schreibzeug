<a id="text-internals"></a>

# Markdown and text files, inside

For developers. For using it, see [Markdown and text files](https://schreibzeug.app/text.html).

Schreibzeug opens Markdown notes (`.md`) and plain text files (`.txt`) in an editor of their own,
creates them through “New” and saves them as what they are: the same encoding, the same
line endings, no format of its own. A file that nobody has edited is never written.


## Writing Markdown

The editor is [CodeMirror 6](https://codemirror.net) (MIT), in `packages/text-editor`. It keeps
the text as Markdown and only displays it formatted; there is no rich text model that would rewrite
the Markdown on every save (lists, blank lines and tables stay as they were
typed). Three views, remembered per browser:

| View | What it shows |
|---|---|
| Live | Headings, bold, italic, code, links, quotes, bullets and task checkboxes formatted; the markup characters (`#`, `**`, the link's address …) appear on the lines where the cursor is. Tables and code blocks stay source, in a monospace font. |
| Split | The source on the left, a preview on the right, rendered by the same parser (`@lezer/markdown` with GitHub's tables, task lists and strikethrough). |
| Source | The source alone, in a monospace font. |

The toolbar and the “Format” menu write Markdown into the text, just as typing would: a heading level for the line,
`**` around the selection (removed again inside bold text), `- `, `1. ` or `- [ ] ` before the selected lines, a link,
a table with a header row, a horizontal rule.

Ticking a task's checkbox in the live view writes `[x]`. Ctrl+B and Ctrl+I work as in the other editors; Enter
continues a list or a quote. The commands are pure functions over CodeMirror's state (`src/commands.ts`), tested
without a browser.

The preview escapes all text: raw HTML in the Markdown appears as text, and links and images
only lead to `http(s)`, `mailto` or a relative address (`src/preview.ts`).

A `.txt` file opens in the same editor in a monospace font, without toolbar, preview
or Markdown.

## Keeping the file as it is

`src/codec.ts` reads the bytes and writes them back:

- **Encoding**: a byte order mark decides (UTF-8, UTF-16 LE/BE); without one, UTF-8 if the bytes are valid UTF-8,
  otherwise Windows-1252, which older German text files from Windows use.

  A character for which the file's encoding has no byte (an emoji in a Windows-1252 file) is not dropped: saving fails
  with a message that names it.
- **Byte order mark**: kept if there was one; a new file has none.
- **Line endings**: the editor works with `\n`; saving writes the ending that most
  lines had (LF, CRLF or CR), also for lines that were inserted with a different one. A
  new file uses LF.

The status bar shows the cursor, the encoding, the line ending and the file type. An unchanged text with a single kind
of line ending encodes to the same bytes it was read from (`test/codec.test.ts`); in a file whose lines end
differently, a save gives all of them the most common ending.

That is why an unchanged file is never written: saving without a change saves nothing, and `write_text` appends to the
bytes as they are.

## Saving

A text file has no editing session and no relay: the editor saves the whole file, by hand or two seconds after the
last change (15 seconds after a failed save).

Every save happens **over the version it came from**: it sends `If-Match: "<sha256>"`, the SHA-256 of the bytes it
opened or last saved, and the server only saves it as long as that is still the latest version
(`apps/server/src/files/repository.ts` `addVersion`, checked in the same transaction; on the desktop, the bytes on
disk, so a write by another program counts too).

Otherwise it answers 409 with the code `changed_since`, and the editor stops saving on its own and asks:

- **Save as copy** keeps this text as “… (Kopie).md” (in English “… (Copy).md”) next to the file (in “My files” if the
  file belongs to someone else) and opens that;

  Whoever closes the question and types on before the copy is saved stays with their text, and a note in the header,
  and in the question when it opens again, says that the copy lacks the latest changes.

  Whoever has left the file is not taken to the copy (`apps/web/src/editor/use-text-copy.ts`).
- **Discard and reload** opens the latest version and discards this text, but only once that version has loaded. If
  loading fails, the question says why and the text stays. Whoever closes the question while it loads keeps the text,
  too (`loadNewer` in `apps/web/src/editor/use-text-file.ts`).

Whoever leaves the file right after typing loses nothing: the editor saves first, and asks only if that does
not work ([Leaving the document](collaboration-saving.md#leaving-the-document)). If someone else has saved the file,
the question above comes instead; whoever closes it and leaves again is asked whether to leave without saving.

If the answer to a save is lost, the editor does not know whether its copy is in the file. The text then
counts as not saved, even after an undo, and the next try saves over the version before or over that copy,
whichever is the latest (`storeOver` in `apps/web/src/editor/use-text-save.ts`).

If the session ends while there is unsaved text, the sign-in takes the editor's place and the text waits in the memory
of that tab (`apps/web/src/lib/text-drafts.ts`).

Once the same person has signed in again there and the file opens, the text is back and saves on its own, over the
version it came from: if someone saved the file in the meantime, the question above comes. If the person may only read
the file by then, it opens without the text, which is dropped, and a message says so. Saving it as a copy is deliberately
not offered: the case is rare, and the copy would need a dialog of its own. Until the editor has the text, it keeps
waiting: closing the window while the file loads does not lose it. Text that the person chose to leave unsaved does not
wait (`apps/web/src/editor/use-unsaved-text.ts`).

The sign-in page says that text waits, but not in which file: whoever is not signed in can read it there, too. Kontext
keeps its mark for unsaved changes meanwhile (`apps/web/src/embed/bridge.tsx`).

The text is dropped when someone else signs in or the person signs out in that tab, also through Kontext. It reaches
the browser's storage only for the way through another sign-in service (Kontext), which reloads the page:
`sessionStorage` of the tab holds it until the app is back, and deletes it then.

Whoever closes the tab or reloads the page before the file is open again loses the text; the browser asks first. The
desktop app shows a dialog instead, on every page where text still waits: the sign-in, a link that needs no session,
or the file if it does not load (`apps/web/src/account/waiting-text.tsx`). It also asks while the server has not yet
answered with the way to another sign-in service, and the page does not go there before the question is answered and
one more second has passed, so that the app has the answer: from a page on its way it gets none any more on Linux, and
it closes the window. If the page is already on its way, the question stops it (`window.stop`), and after the answer
the way starts anew, because the server may have used up the first one. Back from the other service with the browser's
"Back", the page reloads: the browser may show it as it left, still on its way. On that service's page nobody asks: it
is not Schreibzeug's.

So two windows on one note never overwrite each other unnoticed. Real-time editing of
text files by several people, with the others' cursors, would need a relay of its own (Yjs over a
WebSocket route); that isn't part of it yet.

Before a version is restored from the editor, it saves what is still open, so that text is a version of its own. If
someone else saved the file, the question above comes instead, and if the save fails, the list of versions says so; in
both cases nothing is restored. Whoever closes the list and types on while it runs is asked as well, unless that was
saved before the restore and so is a version too (`apps/web/src/editor/use-restore.ts`).

Versions, restoring, sharing, links, copies and renaming work as for any other
file ([Files](https://schreibzeug.app/files.html)).
