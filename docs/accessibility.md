---
title: "Accessibility: keyboard and screen reader"
description: >-
  How far Schreibzeug works with a screen reader and the keyboard alone, which shortcuts help, and
  where it falls short of WCAG 2.2 AA.
---

# Accessibility { #accessibility }

The goal is **WCAG 2.2 level AA**, the core of EN 301 549 and of the German BITV 2.0 for public bodies.
The interface around the document passes their automated checks. The document itself is drawn on a
canvas, which [sets limits](#where-it-falls-short).

## Turn on screen reader support { #screen-reader-support }

It is **off until you switch it on**: *Help → Screen reader support*, or **Ctrl+Alt+Z** in the document
(on a Mac also Ctrl+Shift+Z). The browser remembers it.

| In | It reads out |
|---|---|
| Text documents | characters, words and lines as you move; selections |
| Spreadsheets | cell value and address, selected ranges, the sheet |
| Presentations | slide number, selected object with its alt text |
| Images and shapes | kind, text, title and description |

## Work with the keyboard { #the-interface }

| Keys | What happens |
|---|---|
| **F6**, **Shift+F6** | switch between document, menu bar, toolbar and sheet tabs |
| **Shift+F10** or menu key | open the context menu, also of a row in the file list; Escape returns to where you were |
| **Space**, **Ctrl+A**, **Escape** | in the list of a folder: select a row, all rows, none; the number is read out |
| Arrow keys, Home, End | move along the menu bar, a toolbar or the sheet tabs |
| **Enter**, **Space** | open a menu, or switch to the sheet |

In the document, Tab is a tab, so **F6 is the way out**. In a window narrower than 640 px, F6 goes to the
*Tools* button, which unfolds the menus. All shortcuts of an editor are under *Help → Keyboard shortcuts*.

“Saved” is not read out; problems with saving are.

## Where it falls short { #where-it-falls-short }

- **The document is a canvas.** You hear what is announced but cannot browse it: no reading mode, no “read all”, no jumping between headings.
- **Not announced:** headings, list levels, position in a table and typed text.
- **PDFs** are not read out at all.
- **Images:** existing alt text is read and kept, but there is no dialog to add one.
- **Exported PDFs** are not tagged (PDF/UA).
- **No full test** with NVDA, VoiceOver and TalkBack yet.

For an accessibility statement this means **“partially compliant”**, with the points above as the content
that is not accessible. Details and automated checks: [accessibility internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accessibility-internals.md).
