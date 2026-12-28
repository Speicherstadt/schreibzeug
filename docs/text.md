---
description: >-
  Markdown and plain text files in Schreibzeug: live, split and source view; the file keeps its
  encoding and line endings.
---

# Markdown and text files { #markdown-and-text-files }

Schreibzeug opens Markdown notes (`.md`) and plain text files (`.txt`) in an editor of their own,
creates them through “New” and saves them as what they are: the same encoding, the same
line endings, no format of its own. A file that nobody has edited is never written.

![A Markdown note in the live view: headings, a task list and a quote shown formatted, the markup characters only on the line being edited](screenshots/text-light.png)

## Writing Markdown { #writing-markdown }

The editor is [CodeMirror 6](https://codemirror.net) (MIT), in `packages/text-editor`. It keeps
the text as Markdown and only displays it formatted; there is no rich text model that would rewrite
the Markdown on every save (lists, blank lines and tables stay as they were
typed). Three views, remembered per browser:

| View | What it shows |
|---|---|
| Live | Headings, bold, italic, code, links, quotes, bullets and task checkboxes formatted; the markup characters (`#`, `**`, the link's address …) appear on the lines where the cursor is. Tables and code blocks stay source, in a monospace font. |
| Split | The source on the left, a preview on the right, rendered by the same parser (`@lezer/markdown` with GitHub's tables, task lists and strikethrough). |
| Source | The source alone, in a monospace font. |

The toolbar and the “Format” menu write Markdown into the text, just as typing would:
a heading level for the line, `**` around the selection (removed again inside bold text),
`- `, `1. ` or `- [ ] ` before the selected lines, a link, a table with a header row, a
horizontal rule. Ticking a task's checkbox in the live view writes `[x]`. Ctrl+B and
Ctrl+I work as in the other editors; Enter continues a list or a quote. The
commands are pure functions over CodeMirror's state (`src/commands.ts`), tested without a
browser.

The preview escapes all text: raw HTML in the Markdown appears as text, and links and images
only lead to `http(s)`, `mailto` or a relative address (`src/preview.ts`).

A `.txt` file opens in the same editor in a monospace font, without toolbar, preview
or Markdown.

## Keeping the file as it is { #keeping-the-file-as-it-is }

`src/codec.ts` reads the bytes and writes them back:

- **Encoding**: a byte order mark decides (UTF-8, UTF-16 LE/BE); without one, UTF-8 if the
  bytes are valid UTF-8, otherwise Windows-1252, which older German text files from Windows
  use. A character for which the file's encoding has no byte (an emoji in a
  Windows-1252 file) is not dropped: saving fails with a message that
  names it.
- **Byte order mark**: kept if there was one; a new file has none.
- **Line endings**: the editor works with `\n`; saving writes the ending that most
  lines had (LF, CRLF or CR), also for lines that were inserted with a different one. A
  new file uses LF.

The status bar shows the cursor, the encoding, the line ending and the file type. An
unchanged text with a single kind of line ending encodes to the same bytes it was read from
(`test/codec.test.ts`); in a file whose lines end differently,
a save gives all of them the most common ending. That is why an unchanged file is never written:
saving without a change saves nothing, and `write_text` appends to the bytes as they are.

## Saving { #saving }

A text file has no editing session and no relay: the editor saves the whole file,
by hand or two seconds after the last change (15 seconds after a failed
save). Every save happens **over the version it came from**: it sends
`If-Match: "<sha256>"`, the SHA-256 of the bytes it opened or last saved, and
the server only saves it as long as that is still the latest version
(`apps/server/src/files/repository.ts` `addVersion`, checked in the same transaction; on the
desktop, the bytes on disk, so a write by another program counts too).
Otherwise it answers 409 with the code `changed_since`, and the editor stops saving on its own and
asks:

- **Load new version** discards this text and opens the latest version;
- **Save as copy** keeps this text as “… (Kopie).md” (in English “… (Copy).md”) next to the file
  (in “My files” if the file belongs to someone else) and opens that.
  Whoever closes the question and types on before the copy is saved stays with their text, and a note in
  the header, and in the question when it opens again, says that the copy lacks the latest changes.
  Whoever has left the file is not taken to the copy (`apps/web/src/editor/use-text-copy.ts`).

Whoever leaves the file right after typing loses nothing: the editor saves first, and asks only if that does
not work ([Leaving the document](collaboration.md#leaving-the-document)). If someone else has saved the file,
the question above comes instead; whoever closes it and leaves again is asked whether to leave without saving.

If the answer to a save is lost, the editor does not know whether its copy is in the file. The text then
counts as not saved, even after an undo, and the next try saves over the version before or over that copy,
whichever is the latest (`storeOver` in `apps/web/src/editor/use-text-save.ts`).

If the session ends while there is unsaved text, the sign-in takes the editor's place and the text waits in
the memory of that tab (`apps/web/src/lib/text-drafts.ts`). Once the same person has signed in again there and
the file opens, the text is back and saves on its own, over the version it came from: if someone saved the file
in the meantime, the question above comes. If the person may only read the file by then, it opens without the
text. The text is dropped when someone else signs in or the person signs out in that tab. It reaches the
browser's storage only for the way through another sign-in service (Kontext), which reloads the page:
`sessionStorage` of the tab holds it until the app is back, and deletes it then. Whoever closes the tab or
reloads the sign-in page before signing in loses the text; the browser asks first.

So two windows on one note never overwrite each other unnoticed. Real-time editing of
text files by several people, with the others' cursors, would need a relay of its own (Yjs over a
WebSocket route); that isn't part of it yet.

Versions, restoring, sharing, links, copies and renaming work as for any other
file ([Files](files.md)).

## Claude and other MCP clients { #claude-and-other-mcp-clients }

`read_document` reads `.md` and `.txt`, `upload_file` with `text` creates a note, and
`write_text` replaces the text of a note or text file or appends to it, in its own
encoding and with the file's line endings, over the version it read
([MCP server](mcp.md#tools)).

## Tests { #tests }

- `packages/text-editor/test`: encoding, byte order mark and line endings in a round trip; the
  toolbar commands; the preview and its escaping; the “changed” state and the
  editor's views (happy-dom).
- `apps/server/test/files.test.ts`, `apps/local/test/files.test.ts`: empty notes and
  text files, saving over a version, a rejected save that leaves the file as it
  was, two saves over the same version.
- `apps/server/test/mcp-create.test.ts`: `write_text` in a Windows-1252 file with CRLF.
- `e2e/text.spec.ts`: a note created through “New”, formatted through the toolbar and saved
  on its own; the split view; a Windows file kept byte for byte; two windows
  on one note; a copy that is saved while someone types on or leaves.
- `e2e/text-session.spec.ts`: unsaved text after the session ended: signing in again, also through Kontext;
  a file someone saved in the meantime; another person signing in.
