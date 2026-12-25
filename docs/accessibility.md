---
description: >-
  Accessibility in Schreibzeug: WCAG 2.2 AA as the goal for the interface, the engine's screen
  reader support (off until switched on, Ctrl+Alt+Z), keyboard operation, how it is checked and
  where a document drawn on a canvas reaches its limits.
---

# Accessibility { #accessibility }

Schreibzeug should be usable with a screen reader, with the keyboard alone and with large text.
The goal is **WCAG 2.2 level AA**, the core of the European standard EN 301 549 and of the
German BITV 2.0 for public bodies. The interface around the document passes their
automated checks; the document itself is drawn by the engine on a canvas, which sets
limits that are described below.

## The interface { #the-interface }

- Every button without text has a name (“Bold”, “Comments”), icons next to text are hidden from
  screen readers, and messages like an error are read out
  (`role="status"`, `role="alert"`). The page is marked up in the language of its texts.
- **The tab** is named after the page (“Trash – Schreibzeug”), in an editor after the file, so tabs can be told
  apart and a screen reader says where one is when a page loads, on switching tabs or when asked
  (`src/ui/document-title.ts`).
- **Saving:** a screen reader hears why a file was not saved or did not open, that the connection
  was lost, and that the page has to be reloaded. The line for it is there from the start, also
  empty (`SaveNotice` in `src/editor/save-status.tsx`). “Saved” is not read out: the editor saves
  on its own a few seconds after a change.
- **Menu bar** following the [ARIA menu bar pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/):
  left and right go along the menus (and switch an open one), Enter, Space or down
  open a menu at its first item, up and down go through it, Home and End to the first
  and last, Escape back to the menu bar (`src/ui/menu-bar.tsx`, `src/ui/menu-keys.ts`).
- **F6 and Shift+F6** switch between the document, the menu bar and the toolbar, as in Word and LibreOffice, and in a
  spreadsheet also the sheet tabs. They work in notes and text files, too; after the engine failed, the notice stands in for the toolbar
  ([The editing engine](engine.md#when-the-engine-fails)). In the document, Tab is a tab (a cell, a form field), so
  F6 is the way out; it leads back to the cursor where it was. In a window narrower than 640 px (a phone,
  or 400 % zoom) the menu bar and the toolbar are folded away: F6 then goes to the *Tools* button, which
  unfolds them. From there Tab leads to *Save*, and Shift+Tab to the buttons before it, the file name and *Back*.
  After F6, and in a context menu opened with a key, the focus ring always shows, even if the mouse was
  used before.
- **Shift+F10 and the menu key** open the context menu in every editor, where the cursor, the cell or the
  selection is; the first item has the focus, and Escape leads back into the document.
- **The sheet tabs** of a spreadsheet are one Tab stop, on the sheet in view, as the
  [ARIA tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) with manual activation has it: left and right,
  Home and End go along the tabs, Enter or Space switches to the sheet (`src/sheets/sheet-tabs.tsx`). If someone else
  deletes the sheet whose tab has the focus, it goes to the tab of the sheet in view.
- **After the search bar, a dialog, a menu, a new comment or a button in the header, the toolbar, the sheet
  tabs, the comments or the mail merge bar** the focus is back in the document, so typing goes on there, also
  once the comments are closed. A button or list used with the keyboard keeps the focus or gets it back,
  unless the button is then disabled or gone, such as *Next recipient* at the last one in the mail merge bar. With
  the keyboard, too, an entry chosen in the menu bar, Enter or Escape in the file's name and the last tracked change
  accepted or rejected at the cursor lead into the document. Deleting a comment with the keyboard leads to the next
  one, else the one before, after the only one to the button that closes the comments; sending an answer leads back
  into its field, or on a touch screen to the comment. On a touch screen the document only gets the focus after
  Escape, because the on-screen keyboard would open.
- **Menu entries of which only one holds**, such as the alignment, the zoom or how a list is sorted, are a named
  group of `menuitemradio`; switches like bold are `menuitemcheckbox`, as
  are superscript and subscript, which stand next to them (`src/ui/menu-choice.ts`).
- **File pages** say that they load, that a folder or list is empty, how many files are uploading and that a list
  already shown is not up to date in one `role="status"` line of the frame, which stays when the page changes
  (`src/files/page-status.tsx`); the search has a line of its own for loading and the number of hits.
- **The questions** before emptying the trash, deleting for good, locking or deleting an account and giving
  up the admin role have the consequences as the dialog's description, so a screen reader can read them out when
  the dialog opens, and start with the focus on “Cancel” (`src/ui/confirm-dialog.tsx`), as the
  [ARIA dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) suggests. Four more dialogs have
  their short text as the description: signing through a link, where the focus starts on “Cancel”; declining
  to sign, where it starts in the field for the reason; the one for a text file that was changed meanwhile,
  where it starts on “Save as copy”, which keeps the text; and the note that the last sheet cannot be deleted,
  where it starts on “OK”.
- **Toolbars** are one Tab stop each, as the
  [ARIA toolbar pattern](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/) intends: Tab reaches
  the last button used, the arrow keys, Home and End go along the buttons; lists like
  the font keep their own stop and their arrow keys (`src/ui/roving-toolbar.ts`).
- **The file list** is a table whose column heads are buttons that sort it, with `aria-sort` on
  the sorted one and the new order read out; a row's actions besides *Share* are in a menu button
  ([files.md](files.md#file-list)).
- **Menu buttons** follow the [ARIA menu button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/):
  Enter, Space or down open the menu at its first entry, and after a choice or Escape the focus
  goes back to the button (`src/ui/menu.tsx`); in an editor, used with the mouse, it goes into the document.
- On a phone, buttons in the file list and in the dialog for moving, and the entries of menus, are at least 44 px high.
- A menu never runs past the left or right edge of the window, also at 320 px and after a phone is turned; with type
  twice as large, its entries wrap (`src/ui/use-popover.ts`). Where it does not fit under its button, it opens above
  it if there is more room, and a menu that is still too long scrolls by itself, without moving the page. It then ends
  in the middle of an entry, which shows that more follow (`src/ui/fit-height.ts`). Only where not even one entry would
  fit does the page scroll instead.
- **Text fields and lists to choose from** have a border of at least 3:1 against the page, the same focus
  ring as buttons, and in forms on a phone a height of 44 px (`src/ui/input.tsx`, `src/ui/select.tsx`).
  Exceptions, both with the ring: the file name in the editor has a border only on hover; a spreadsheet's name
  box and formula bar have only the lines of their bar, and the ring lies inside them.
- **What is used while the document still loads** keeps the focus when that is done: a dialog, the file
  name, an open menu.
- Each editor's **keyboard shortcuts** are under *Help → Keyboard shortcuts*.
- The engine's input carries the file's name, so a screen reader says which document
  has focus.

## Screen reader support { #screen-reader-support }

The engine can read out what happens in the document (`common/workerspeech.js`): it writes into
an `aria-live` region next to its input, which a screen reader announces. **It is off until
it is switched on**, under *Help → Screen reader support* or with
**Ctrl+Alt+Z** in the document (on a Mac also Ctrl+Shift+Z). Switched off, the engine doesn't even
listen for it, so it costs nothing; switched on, it compares the selection once per
cursor movement. The choice is stored in the browser (`schreibzeug.screenreader`), the way
web-apps stores it.

What it reads out:

| | |
| --- | --- |
| Text documents | with the arrow keys the character, with Ctrl the word, up and down the line; a selection with “selected” |
| Spreadsheets | the cell's value and address, a selected range from its first to its last cell, the sheet when switching |
| Presentations | the slide number, a selected object with its alt text |
| Images and shapes | their kind, text, title and description (alt text) |

The words around the text (“selected”, “empty cell”, “slide”) follow the interface language
(`apps/web/src/editor/engine-texts.ts`, from `apps/web/messages/`).

## How it is checked { #how-it-is-checked }

`e2e/accessibility.spec.ts` checks sign-in, the file list, the search, the settings and every editor
(document, spreadsheet, presentation, note) with
[axe-core](https://github.com/dequelabs/axe-core) against the WCAG 2.2 AA rules, light and dark, and at
the width of a phone the file list, *Recent*, the trash and the settings;
a single violation makes it fail. Every axe check of the interface goes through `e2e/axe.ts`,
which waits until animations have ended. The spec also goes through the menu bar with the keyboard
and checks that screen reader support reads out a selection in German, is remembered and responds to
Ctrl+Alt+Z, that F6 leads out of a document and a spreadsheet and back again, and that a toolbar is
one Tab stop. `e2e/regions.spec.ts` checks F6 in notes, text files and to the sheet tabs, and the arrow keys there.
`e2e/leave-document.spec.ts` checks F6 in a narrow window and the focus ring after the mouse
in all four editors. The other end-to-end tests find elements the way a screen reader does, by role and
name.

`apps/web/theme.test.ts` works out the contrast, light and dark, of the colours for errors and warnings
on every surface they appear on and of the border of fields; on the desktop app's start page, of the
errors and of the address field's border and placeholder. It allows no Tailwind
`red-*` or `amber-*` class in the components.

`e2e/field-errors.spec.ts` checks in three dialogs that an invalid field is described by its message, so
that it is read out again on coming back to the field, and that main buttons and the current place in the
navigation have a visible edge in forced colours (the contrast mode of the system). `e2e/forced-colors.spec.ts`
checks there that what is chosen, pressed or open can be told from the rest, that the focus on the chosen
sheet, view and colour can be seen, that the colours of the palette stay and that the main buttons of the desktop
app's start page have an edge. `e2e/chosen-focus.spec.ts` checks without forced colours, light and
dark, that the focus can be seen on every view of a note and on the chosen colour, and that chosen and focused
colours can be told apart.

`e2e/forced-colors-content.spec.ts` checks in forced colours that the signature pad keeps its white
surface under the dark ink, that matches in a note, the caret and what is selected in them and the bullets of a list
are visible, and that the size chosen for a new table can be told from the rest, as can the focus in it.

`e2e/dialog-failures.spec.ts` checks the dialogs for names and for sharing when the server fails: the message is
there, and again after a second try, but the field is marked as invalid only when what was typed is the reason.

`e2e/trash.spec.ts`, `e2e/admin.spec.ts` and `e2e/account-delete.spec.ts` check the description and the focus of
the questions, `e2e/sign-link.spec.ts`, `e2e/text.spec.ts` and `e2e/spreadsheet.spec.ts` those of the four
other dialogs that have a description.

`e2e/announcements.spec.ts` checks that loading, an empty list and an upload are said in a line that is there
before its text, and that the menu *View* of a PDF names its choices.

A machine only finds some of the problems: whether a label makes sense and a task
can be done with a screen reader takes a human.

## Where it falls short { #where-it-falls-short }

- **The document is a canvas.** A screen reader hears what the engine announces but cannot
  browse through the document: no reading mode, no “read all”, no jumping between
  headings. Headings, list levels and the position in a table are not
  announced, and neither is typed text.
- **PDFs** are not read out at all; the engine has no descriptions for them.
- **Alt text** that a document brings along is read out and kept on save; there
  is no dialog yet to add it to an image.
- **Exported PDFs** are not tagged (PDF/UA).
- A full pass with NVDA, VoiceOver and TalkBack is still pending.

For an accessibility statement this means “partially compliant”, with the points above as the
content that is not accessible.
