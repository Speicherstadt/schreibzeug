---
title: "Write Markdown and plain text files"
description: >-
  Notes with live preview, checklists and tables. The file keeps its encoding and line endings, and
  nobody overwrites your work unnoticed.
---

# Markdown and text files { #markdown-and-text-files }

Schreibzeug opens `.md` and `.txt` files in an editor of their own and saves them as what they are: same
encoding, same line endings. A file nobody has edited is never written.

![A Markdown note in the live view: headings, a task list and a quote shown formatted, the markup characters only on the line being edited](screenshots/text-light.png)

## Write { #writing-markdown }

Create a note with **New**. Choose one of three views; the browser remembers it.

| View | What it shows |
|---|---|
| Live | formatted text; `#`, `**` and links appear on the line you edit. Tables and code stay source. |
| Split | source on the left, preview on the right |
| Source | the source alone |

The toolbar and the **Format** menu write Markdown for you: headings, bold, lists, checklists, links,
tables. Ctrl+B and Ctrl+I work, and Enter continues a list. Raw HTML shows as text in the preview.

A `.txt` file has no toolbar and no preview.

## Saving and conflicts { #saving }

The editor saves two seconds after your last change, or when you press Save. It saves before you leave.

If someone else saved in the meantime, it asks:

- **Save as copy** keeps your text in a copy next to the file (or in “My files”).
- **Discard and reload** opens their version and throws your text away for good. If their version cannot be loaded, your
  text stays.

Restoring an older version from the editor saves your text first. If that fails, nothing is restored, and you can
download your text under **File**; if someone else saved in the meantime, it asks as above.

There is no editing together in text files: whoever saves second is asked (above).

!!! warning "Signed out while you had unsaved text?"
    The sign-in page says so. Sign in again in the same tab with the same account: the text is back. Closing or
    reloading the tab before that loses it; the browser or the desktop app asks first. It is also dropped if someone
    else signs in there, you sign out, or you may now only read the file; then a message says so.

## Encoding and line endings { #keeping-the-file-as-it-is }

- **Encoding:** a byte order mark decides (UTF-8 or UTF-16); otherwise UTF-8, or Windows-1252 for older files. A character the encoding cannot hold makes saving fail, with a message.
- **Line endings:** kept. A file with mixed endings gets the most common one on save. New files use LF.

AI assistants can read, create and change notes ([MCP](mcp.md)).
