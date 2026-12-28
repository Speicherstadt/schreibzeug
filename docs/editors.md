---
title: "Edit documents, sheets and slides"
description: >-
  Which formats Schreibzeug opens and saves, what gets lost, mail merge, spell check, printing, charts,
  pivot tables and slide shows in the browser.
---

# Documents, sheets and slides { #editors }

Open a text document, spreadsheet or presentation from the file list: it is edited in the browser and saved as the
format it came in. PDFs and text files have their own pages ([PDFs](pdf.md), [text files](text.md)).

**Jump to:** [formats](#formats) · [text documents](#documents) · [spreadsheets](#spreadsheets) ·
[presentations](#presentations) · [pictures](#pictures) · [print and export](#print-and-export)

## Formats { #formats }

| You open | What happens |
|---|---|
| .docx, .xlsx, .pptx | Edited and saved as they are |
| .odt, .ods, .odp | Edited and saved as OpenDocument, [with limits](#opendocument-limits) |
| .doc, .rtf, .xls, .ppt | A copy in the new format is created and opened |
| .csv | Opens as a spreadsheet and is saved as CSV |

The copy of an old file lies next to it, under a free name; the original stays. If the file is only shared with you,
the copy goes to your own files.

- **CSV keeps only the values of one sheet,** the one shown when saving. Other sheets, formulas and formatting are lost.
- **The delimiter** stays as it was.
- **Downloads:** *File → Download* gives the file in its format; a spreadsheet also as CSV (the shown sheet only).

### OpenDocument limits { #opendocument-limits }

- **Comments (.odt):** a reply becomes a comment of its own, and a resolved comment is open again.
- **Comments:** some in text boxes, headers or footers of an .odt are lost.
- **Comments on slides (.odp):** line breaks already lost in an earlier save stay lost, a reply becomes a comment of its own, “Resolved” is not saved.
- **Headers and footers:** page styles that change back and forth can come in wrong.
- **Forms:** a dropdown list loses the value the form is reset to. An .ods or .odp with such a field does not open.
- **Fields in headers and footers** are missing in the editor and after the next save.

Check important .odt files after the first save. Details: [other formats](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md#other-formats).

## Text documents { #documents }

- **Layout:** paper size, orientation, margins, headers, footers, page numbers, footnotes and a table of contents.
- **Review:** *Track changes* applies to everyone and is saved in the file; accept or reject changes one by one or all.
- **Spell check:** German and English, on your computer. Switch it in *Review → Spell check*. Other languages stay unmarked.
- **Search:** Ctrl+F finds, Ctrl+H replaces. Ctrl+K adds a link; Ctrl+click opens one.

On a phone a text document opens in a mobile view without headers and footers (*View → Mobile view*). The saved
file does not change.

On a phone, menus and toolbar appear after a tap on **Tools**. For spelling suggestions, right-click the word.

### Mail merge { #mail-merge }

1. Open the letter and choose **Mail merge → Select recipients…**.
2. Pick a spreadsheet (.xlsx, .ods, .xls or .csv). The first sheet counts, and its first row names the fields.
3. Insert the fields into the letter and check them in the **Preview**.
4. **Create the letters:** one document with a page per recipient, saved as “\<Name> – Mail merge.docx” beside the letter.

## Spreadsheets { #spreadsheets }

!!! warning "German number format"
    Numbers use a decimal **comma**, and function arguments are separated by **;**. Function names are English, as in `SUM`.

- **Work with data:** sort, filter, freeze rows or columns, merge cells.
- **Charts:** column, bar, line, pie and area.
- **Rules:** *Data → Dropdown list…*, and data bars or a color scale under *Format*.
- **Pivot tables:** *Insert → Pivot table…* puts it on a new sheet. After changing the data, choose *Refresh*.

If you sort one column and there is data beside it, the whole rows are sorted along.

!!! warning "Sorting while others work"
    If someone else is working in those rows, only your selection is sorted and the rows no longer match. Undo it.

## Presentations { #presentations }

Add slides with a layout, pick a theme under *Design* and a transition under *Transitions*. *View → Notes* shows the
speaker notes.

**Present** shows the slides full screen, from the beginning or the current slide. Arrow keys or space go on,
Escape ends. People with view access can present too.

## Pictures and linked files { #pictures }

Insert PNG, JPEG, GIF or BMP, or paste a screenshot. Pasted pictures from other websites are left out: the
server never fetches them.

This table holds for .docx, .xlsx and .pptx. **OpenDocument and RTF files do not protect** such pictures.

| In the file | What you see |
|---|---|
| EMF, WMF, rare formats, linked pictures | A grey box; saving keeps the original |
| TIFF and a few others | A smaller preview; saving keeps the original |
| SVG | The picture stored beside it; without one, nothing |
| BMP | Saved as PNG |

- **Linked films, sounds and sheets** stay links, except when copied into another document.
- **Lost:** linked objects in a .xlsx, and linked objects without a preview picture.
- **A copy in another document** of a grey box or preview stays the box or smaller picture.
- **SVG is not saved** in .ods and .odp, and can be lost in some .odt and .pptx files.
- **If an embedded video, sound or object cannot be read,** nothing is saved and a message says why.

## Code and fonts { #code-and-fonts }

Macros, custom spreadsheet functions and scripts in a file **do not run**. There is no macro editor and there are no
plugins.

- **A font that cannot be loaded** is replaced by Liberation Sans (like Arial). Missing characters show as boxes.
- **In a PDF** made meanwhile, such a character can be missing.
- **A file that needs a font to open** does not open while that font is missing.

## Print and export { #print-and-export }

In the **File** menu: **Download as PDF**, **Download as PDF/A** for archiving, **Print** (Ctrl+P). In Safari, on iOS
and on Android, “Save as PDF” in the print dialog gives pictures of the pages: use **Download as PDF** instead.

If your server has an [archive](files.md#saving-to-an-archive), **Save to archive…** is there too.

## When the editor stops { #when-the-editor-stops }

After an internal error the file is view-only and nothing is saved any more. A notice offers **Download copy** and
**Reload**.

!!! warning "Download the copy first"
    What the server has not received is only in this copy.
