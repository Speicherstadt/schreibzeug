<a id="engine-interface"></a>

# Commands, menus and input

For developers: the calls between the React interface and the engine.

## Commands and state

The interface never calls the engine. `editor-core` translates engine events into `EditorState`
(`src/events.ts`, `src/state.ts`) and offers commands (`src/commands.ts`):

| Command | Call in the engine | Event back |
|---|---|---|
| bold, italic, underline | `put_TextPrBold/Italic/Underline(value)` | `asc_onBold/Italic/Underline` |
| font size | `put_TextPrFontSize(size)`; with several sizes selected `FontSizeIn()`, `FontSizeOut()` | `asc_onFontSize`, with several sizes without a number |
| alignment | `put_PrAlign(AscCommon.align_*)` | `asc_onPrAlign` |
| undo, redo | `Undo()`, `Redo()` | `asc_onCanUndo`, `asc_onCanRedo` |
| strikethrough | `put_TextPrStrikeout(value)` | `asc_onStrikeout` |
| font | `put_TextPrFontName(name)` | `asc_onFontFamily`; the list: `asc_onInitEditorFonts` |
| text color | `put_TextColor(asc_CColor)`, automatic: `Auto = true` | `asc_onTextColor` |
| paragraph style | `put_Style(name)` | `asc_onParaStyleName`; the list: `asc_onInitEditorStyles` |
| bulleted list, numbered list | `put_ListTypeCustom(preset)`, end: `{ Type: "remove" }` | `asc_onFocusObject`, then `asc_GetCurrentNumberingId` / `asc_GetNumberingPr` |
| insert table | `put_Table(columns, rows)` | `asc_onFocusObject` with a `Table` object |
| rows, columns | `addRowAbove/Below()`, `addColumnLeft/Right()`, `remRow()`, `remColumn()`, `remTable()` | – |
| select all | `asc_EditSelectAll()` | – |
| superscript, subscript | `put_TextPrBaseline(AscCommon.vertalign_*)` | `asc_onVerticalAlign` |
| clear formatting | `ClearFormating()` | – |
| page break | `put_AddPageBreak()` | – |
| cut, copy, paste | `Cut()`, `Copy()`, `Paste()`; `false`: the browser refused | – |
| zoom | `zoomIn()`, `zoomOut()`, `zoom(percent)`, `zoomFitToWidth()`, `zoomFitToPage()` | `asc_onZoomChange(percent)`: `document.zoom` |
| mark as saved | `SetUnchangedDocument()` | `asc_onDocumentModifiedChanged` |
| – | – | `asc_onCountPages` |
| – | – | `asc_onStartAction` / `asc_onEndAction` with `c_oAscAsyncAction.Disconnect`: `document.connected` |
| – | – | `asc_onError` with `EditingError` (-25): `document.failed` ([below](#when-the-engine-fails)) |

## When the engine fails

The engine listens for errors in its frame that nobody caught (`common/apiBase.js`, `window.onerror` and
`onunhandledrejection`). After the first one in an open document it reports `asc_onError` with `EditingError`, leaves
the shared session and stays in view mode for good. While the document is still opening it reports the critical
`ConvertationOpenError` instead, and the file does not open.

After `EditingError` it does not start its `Disconnect` action, so `document.connected` stays true. Other errors that
are not critical do not set this state; that the relay sends an engine away for good is a case of its own
([Collaboration](collaboration-protocol.md#messages)).

`document.failed` is then true until the file is opened again, and the editor becomes view-only:

- It stores no version any more, on its own, with “Save” or Ctrl+S, for an assistant, or after text recognition or a
  digital signature in a PDF.

  The copy lacks what others typed since, and as the newest version it would take that away from them
  ([Collaboration](collaboration-saving.md#when-an-engine-fails)).
- A notice (`apps/web/src/editor/engine-failed-notice.tsx`) takes the toolbar's place, for people who only view the
  file too.

  “Reload” opens the file again without loading the page; “Download copy” gives what this editor holds, with what was
  still being typed into a cell or a field of a PDF: the engine tells the error just before it goes to view mode, and
  `editor-core` ends that input then (`src/engine-errors.ts`).

  Later the engine would drop it. Input the engine refuses, such as an unfinished formula, is not in the copy.
  web-apps advises downloading a copy too, and locks editing (`documenteditor/main` `Main.js`, `EditingError`).
- The warning before closing the tab stays while something is not saved.
- The sheet tabs still switch between the sheets; adding, renaming and deleting them is off.

## What a failed step says

Saving, a PDF, a mail merge and the like first run here in the browser (engine, converter, PDF code) and then send
something. The app keeps the two apart, so a message never blames the server for the editor or the other way round:

- **What runs here** goes through `failureHere` (`apps/web/src/api/client.ts`), mostly by way of `inEditor` or
  `editorFailure` (`apps/web/src/editor/in-editor.ts`). If it fails, the person reads “Something went wrong in the
  editor.”, or a text of the step's own such as “The spreadsheet could not be read.”; the technical error goes to the
  browser's console.
- **What is sent or loaded** goes through `messageOf` (same file as `failureHere`): what the server said, else “The
  server cannot be reached.” A step here that loads something on the way (fonts, pictures, the converter, the text recognition)
  keeps that message too; `UNANSWERED` there knows the browsers' words for it. If the server answers with an error
  instead of the converter or a language of the text recognition, the person reads its status.
- **Opening a file** has its own rule (`whyNotOpened` in `apps/web/src/editor/open-failure.ts`), for the editors,
  older versions and the page to sign. The frame, the engine and the converter only tell that something is missing,
  not why. So the app asks for the page of the frame once more, past the browser's cache. Without an answer, or with
  an error, the person reads that and is asked to reload later. What the app knows already, such as a broken BMP
  picture, is said without asking. If the server answers but a script, a font or the converter did not load, or the
  relay ended the connection meanwhile (signed out, no access any more), they are asked to reload now. Only then is
  it the file, which “may be damaged or protected with a password”. The engine asks for the password of a PDF with
  `asc_onAdvancedOptions`; nobody answers here, so that counts as a failure too (`src/engine-errors.ts`).
- **Texts of `editor-core` for the person** (`src/engine-texts.ts`) are thrown with `errorForPerson` and shown as
  they are. Every other error it throws is technical.

`e2e/editor-failures.spec.ts` checks what it says without an answer, and for a broken spreadsheet, a file that is gone
and a folder that does not load; `e2e/open-failures.spec.ts` checks opening;
`apps/web/src/editor/failures-here.test.tsx` lets the engine fail.

## Builder scripts

`OpenedDocument.runBuilder` runs a script against the engine's Builder API (`word/apiBuilder.js`,
`cell/apiBuilder.js`, `slide/apiBuilder.js`), via `callCommand` (`common/apiBase.js`), the way plugins do it: one
action in the history, recalculated once at the end, in a text document with the lock check for editing together. The
MCP server's jobs for an open document use this (`src/agent.ts`, see
[the MCP server](mcp-internals.md#editing-in-the-open-tab)).

The script is evaluated as it is; so it is wrapped in a function to return a value, and only plain data comes back
(`Asc.checkReturnCommand`).

## Menus and the context menu

The editor's title bar carries a menu bar like a desktop office suite (`apps/web/src/ui/menu-bar.tsx`). “File” and
“Help” are the same in every editor (`src/editor/file-menu.ts`); the editor inserts its own menus in between
(`src/editor/word-menus.ts`), built from the state and the commands above. When “Download” can't make the file, the
header says why, in every editor (`src/editor/use-download.ts`).

The entries follow the desktop editors of web-apps (`documenteditor/main` `Toolbar.js`, `DocumentHolder.js`); the
keyboard shortcuts shown are the engine's own (`word/Editor/Shortcuts.js`).

On a phone the document gets the space: the header is one row (back, name, the save status as an icon, the editor's
own buttons, “Tools” and “Save”), and the menus, the file buttons and the toolbar only appear after a tap on “Tools”
(`src/editor/editor-header.tsx`, `e2e/phone.spec.ts`). Inside Kontext, Kontext leaves out its tab bar below an open
file.

On a phone a text document opens in the engine's mobile view, the way the mobile editor of web-apps opens it
(`documenteditor/mobile` `Main.jsx`, “mobile-view”): `ChangeReaderMode` lays out the text at the width of the screen
in a readable size, still editable, without rulers (`packages/editor-core/src/word-mobile-view.ts`,
`apps/web/src/editor/use-mobile-view.ts`).

It is only a layout (`word/Editor/Layout/ReadView.js`, set without history), so the saved .docx stays as it is. PDF
and printing need the pages: for them the engine returns to the pages, lays them out all at once
(`RecalculateAllAtOnce`, as `asc_Print` does) and switches back to the mobile view. “View → Mobile view” turns it on
on any screen.

It shows no headers and footers, so the cursor never stays in one: switching the view on leaves it, and so does
whatever else would put the cursor there, such as Undo or a search (`leaveHiddenHeaderFooter` in
`src/header-footer.ts`). The next search still goes on from a match there (`searchOnFromHiddenHeaderFooter`).

“Edit header” and “Edit footer” are greyed out there; page numbers can still be added. On a phone a presentation has
its slide list below the slide (`thumbnails-position: bottom`) and its notes hidden until “View → Notes”, the way the
mobile presentation editor of web-apps has it (`presentationeditor/mobile` `Main.jsx`).

The mobile view scales text and indents, and the engine takes these values for the document's own. `editor-core`
corrects that in `word-mobile-view.ts`: It has the engine work out the font size once more for the page
(`documentFontSize`), so the toolbar shows and changes the document's size.

Where the engine reckons the next indent or font size itself (the indent commands, Ctrl+] and Ctrl+[, Tab, Backspace
at the start of a paragraph, and lists), `changeDocumentSizes` has it reckon for the page meanwhile, and
`changeTableIndent` does the same for a table whose cells are selected.

Commands that read widths or page numbers off the laid out document (a new table, adding and removing columns, the
table of contents, F9 on a field) run with the pages laid out, as a PDF does (`changeOnPages`). Then the mobile view
is laid out again as a whole, or a long document would show its start meanwhile.

Text such a command took out keeps the sizes of the page, so Undo has it worked out again (`forgetSizesOnUndo`). For
dragging a table's handle by touch only the table is worked out for the page (`word-mobile-table.ts`): the column or
row gets as many times larger there as on the screen, and the view stays where it is.

Dragging a column border with the mouse still takes the width on the screen, and a new text box is placed by its
edges.

A right-click in the document makes the engine send `asc_onContextMenu` with a `CContextMenuData` (`word/api.js`
`sync_ContextMenuCallback`): the point relative to its view element and whether it was in a header or footer.

`editor-core` adds the position of the view element in the frame (`src/view.ts` `toContextMenuRequest`) and passes the
request on to the `onContextMenu` listeners; the web app adds the position of the frame in the window and shows its
own menu there, the way web-apps does (`DocumentHolder.js` `showPopupMenu`). If you may only view, you get no context
menu.

Shift+F10 and the menu key open it too. In text and presentations the engine does that itself, at the cursor or
the selected object. In the spreadsheet it knows only the menu key and passes no point, in a PDF neither key;
there `onContextMenuKey` (`src/view.ts`) takes them:

- **Spreadsheet** (`cellContextMenuAt`): below the active cell or at the selected object, in the middle of the
  grid if that is out of sight. The name box and the formula bar keep both keys.
- **PDF** (`src/pdf-context-menu.ts`): on the selected thumbnail if the last click was on the thumbnails.

  Otherwise below the field or annotation or at the end of the marked text; in the middle of the view if there is none
  of these or it is out of sight.

The PDF engine remembers a click on a thumbnail (`thumbnails.isInFocus`) until the next click on a page; Delete
then removes the selected page. A new text box, Tab into a form field and a jump from the comments don't clear
that by themselves, so `leaveThumbnails` does.

“Help” contains the editor's keyboard shortcuts, the switch for the engine's screen reader support
([Accessibility](https://schreibzeug.app/accessibility.html)) and “About Schreibzeug” with the license and the link to the
running source code that the AGPL requires (`src/editor/help-dialogs.tsx`).

Cut, copy and paste from a menu go through the engine (`common/clipboard_base.js` `Button_Copy`, `Button_Cut`,
`Button_Paste`). It copies and cuts with the asynchronous Clipboard API, which the frame allows
(`allow="clipboard-read; clipboard-write"`), and pastes with `execCommand` (`isUseNewPaste`).

The frame gets the focus first (`src/view.ts`): after a click in a menu it is on the page, and a browser lets only the
document with the focus write. No element in the frame has the focus then, which `useReturnFocus` counts as lost and
gives it back when the menu closes.

If the browser refuses, as with paste, the entry answers with `false`, and the app tells you which keys you can use,
like web-apps. The engine itself drops a refused write and deletes what was cut all the same (`Copy_New`,
`Button_Cut`). `src/cut-after-write.ts` therefore holds back its deletion (`asc_SelectionCut`) until the browser has
the content.

This covers the menu entries, not Ctrl+X.

When the browser refuses to paste, `Button_Paste` inserts what was last copied in the engine itself (`LastCopyBinary`)
and still answers with `false`. If the clipboard holds something else by then, that is the wrong content; if not,
whoever follows the hint has it twice (in a spreadsheet, Ctrl+V only overwrites the same cell).

`src/view.ts` therefore hides that copy while the menu entry runs, so nothing changes in the document until Ctrl+V. A
touchscreen is the exception (`ownCopy`): without a keyboard the menu is the only way to paste, so the engine's own
last copy goes in, even if the clipboard holds something else by then.

The hint appears when there is none, or when a PDF has no open field for the text. A protected sheet refuses without a
word.

Firefox and Safari can write this way too, but reject the engine's question for the `clipboard-write` permission
(`Check_Copy_New`), and the engine then falls back to `execCommand`. In Firefox that copied the whole cell instead of
what is marked in the formula bar, in WebKit nothing at all.

When the question is rejected and the browser has `ClipboardItem`, `src/view.ts` therefore sets `canUseNewCopy` while
a menu entry runs. Ctrl+C keeps the engine's own way.

<a id="touch-scrolling"></a>

## Scrolling on a touch screen

On a touch screen (`(pointer: coarse)`: phone and tablet, not a laptop that also does touch) Schreibzeug changes three
things in the engine so that scrolling with a finger is smooth and shows no white pages.

Measured on an emulated phone 393 px wide with a pixel ratio of 3.5: only all three together give fewer janky frames
than before and no more white pages. Only releasing the brake was worse than before.

1. **Draw every frame** (`packages/editor-core/src/paint-loop.ts`). The engine draws in a loop
   (`common/Drawings/WorkEvents.js` `PaintMessageLoop`, created with 40 ms in `word/Drawing/HtmlPage.js` and
   `slide/Drawing/HtmlPage.js`).

   Without the `mobile` setting it draws at most every 40 ms (`isUseInterval`), that is at 25 frames per second, and
   in browsers it does not recognize as Chrome or Safari (such as Firefox) the loop runs on a 40 ms timer instead of
   `requestAnimationFrame`.

   On a phone the engine runs in mobile mode and draws every frame on its own (see
   [Mobile mode on a phone](#mobile-mode-on-a-phone)); on a tablet `editor-core` switches the loop over on
   `asc_onDocumentContentReady`.

   A loop that already runs on the timer is rewired directly, not via `Stop`, because that calls a `this.clearTimeout`
   the loop does not have.
2. **Pixel ratio at most 2** (`engine/frame/editor/touch-pixel-ratio.js`, loaded before sdkjs in the frame pages for
   text and presentations). sdkjs sizes every canvas by `window.devicePixelRatio` (`common/device_scale.js`
   `checkDeviceScale`, `common/browser.js` `checkZoom`).

   At 3.5 the canvas has a good three times as many pixels as at 2, and redrawing can no longer keep up while
   scrolling. Text is a touch less sharp at 2.
3. **Draw pages during momentum scrolling too** (text only). When the finger lets go, the text keeps scrolling.

   While that animates, the touch manager sets `NoneRepaintPages` (`common/Scrolls/mobileTouchManagerBase.js`
   `CMobileDelegateEditor.ScrollTo`), and `OnPaint` only shows pages that are already drawn; all others stay white
   until scrolling ends, and the engine discards pages outside the view (`StopRenderingPage`).

   `editor-core` lifts that again after every `ScrollTo`. When zooming with two fingers the engine still holds the
   pages back.

The font size of the mobile view depends on width and pixel ratio: `SetNewMobileMode` lays out the text at the page
width divided by the pixel ratio and scales it by the reading font size divided by 16 (`ReaderFontSizes`, default 16).

At 393 px and pixel ratio 3.5 body text was about 22 CSS pixels (three or four words per line), at pixel ratio 2 only
13.

So when switching on, `word-mobile-view.ts` picks the reading font size that gives about 18 CSS pixels
(`readingFontSize`, at 393 px and pixel ratio 2 the step 22), and writes it into `ReaderFontSizeCur` before
`ChangeReaderMode`, so that the engine lays out the text only once. On the desktop, drawing stays as the engine
intends.

Spreadsheets draw without this loop and without pages.

## Mobile mode on a phone

On a phone (screen narrower than 640 px, `isPhone` in `apps/web/src/editor/use-mobile-view.ts`)
`editor-core` starts the engine of all four editors with `mobile: true`, like the mobile editors of
web-apps (`documenteditor/mobile` `Main.jsx`; `common/apiBase.js` `isMobileVersion`;
`mobileConfig` in `src/paint-loop.ts`). The engine built this mode for touch:

- The keyboard opens after a tap and stays closed while scrolling.

  On iPhone and iPad the text engine puts a transparent, editable `div` over the canvas (`common/text_input2.js`,
  `isSafariMobile`), which only `showKeyboard()` turns on when the finger lifts
  (`word/Drawing/mobileTouchManager.js`); without the mode the keyboard opened and closed again right away.

  So on a phone `keepFocusOnClick` (`src/frame.ts`) leaves finger taps to the engine and only focuses for mouse and
  pen.
- **PDFs** are the exception: there the engine does not open the keyboard.

  On the first tap into a form field it finds no cursor (`GetContextMenuType`), and after that, as in a text box,
  `canEnterText` is false because the pages may only be annotated (`pdf/api.js`).

  `src/pdf-keyboard.ts` gives the engine's input the focus at the end of a tap (`touchend`, the last moment iOS opens
  a keyboard) that hits a form field to write into or an open text box (`canWriteWhereTapped` in `src/pdf-typing.ts`),
  and takes it away after a tap elsewhere; scrolling changes nothing.

  Neither does a long press that opens the context menu (`asc_onContextMenu` comes before `touchend`): the focus in
  the document would close the menu again. The keyboard then opens with the next tap into the field.

  What else a finger needs in a PDF, on a tablet too, is under [PDFs](engine.md#pdfs).
- The loop draws every frame (`common/Drawings/WorkEvents.js` `isUseInterval`).
- Charts and shapes are easier to hit with a finger, you can zoom out to the whole page,
  and the spreadsheet's cell editing opens and closes the keyboard itself (`cell/view/CellEditorView.js`).

The mode hides rulers and scroll bars and switches off the presentation's notes
(`slide/api.js` `asc_setViewMode`, `setNotesEnable(false)`). `slide.ts` allows them again on
`asc_onDocumentContentReady` (`WordControl.setNotesEnable(true)`), hidden, so that “View →
Notes” shows them. Tablet and desktop stay in desktop mode.

## Keyboard focus

The engine receives keys through a hidden text field in its frame (`common/text_input2.js`, ID `area_id`) and cancels
`mousedown` on its canvas. So a click into the page does not take the focus from the app: if a toolbar button had the
focus, typing went nowhere.

`editor-core` listens for `pointerdown` in the frame and, if nothing in the frame holds the keys, focuses the engine's
input (`api.getFocusElement()`, `common/apiBase.js`); the engine's own `focus` handler then turns its key events back
on (`keepFocusOnClick` in `src/frame.ts`; a running [slide show](engine-sheets.md#slide-show) is the exception).

It checks once more when the main button is released: a click into the presentation's notes leaves the focus on the
page's body afterwards. A right-click is left alone there, because then the app's context menu has the focus.

On release it only does so while the frame still has the focus: the filter button in a table's header cell opens the
app's filter dialog as it is pressed, and that dialog keeps the focus it took.

The other way round, when the focus moves from the app into an element of the frame (the spreadsheet's name box after
a menu command), Firefox first reports a `focus` on the frame's document itself; Chromium and WebKit report it on the
frame's window only, as the HTML standard's
[focus update steps](https://html.spec.whatwg.org/multipage/interaction.html#focus-update-steps) say.

The engine's handler on the document takes the document for an element without input and focuses its own input, in
Firefox (`AscBrowser.isMozilla`) after a `setTimeout`, that is after the element that got the focus, so what was typed
there went into the cell.

`keepFocusOnFrameFocus` (`src/frame.ts`) keeps that `focus` on the document from reaching the engine; a `focus` on an
element still does.

The way back out is F6: in the document, Tab belongs to the engine (a tab, the next cell, the next form field), and
Escape and Shift+Tab stay there too.

`shortcutOf` (`src/view.ts`) intercepts F6 and Shift+F6 in the frame before the engine, like Ctrl+F; the web app
switches to the menu bar, to the toolbar, to a spreadsheet's tabs or back into the document (`focus()`, again the
engine's input, or the formula bar while a cell is typed there: `typingIn` in `src/cell.ts`; `src/editor/regions.ts`),
in a narrow window to the *Tools* button while menus and toolbar are folded away.

When the search bar, a dialog, a menu, a toolbar's panel, the field for a new comment or the comments close, the focus
goes back to where it was: to the element in the frame that had it (the engine's input, or the sheet's name box, where
a reference would otherwise overwrite the selected cell), to a button used with the keyboard, otherwise into the
document through the same `focus()`.

A button clicked with the mouse does not get it back: the space bar would press it again instead of typing. web-apps,
too, returns to the document after a dialog (`documenteditor/main` `Main.js`, `onEditComplete`). The browser does none
of this for a `<dialog>` opened from the frame, and a menu entry is gone by then.

`useReturnFocus` (`apps/web/src/ui/return-focus.tsx`) does it for all of them, and only while a document is open (the
menu bar's clicked button lets go of the focus while it still loads, too, see below); the editor registers its
`focus()` with `useDocumentFocus`. Someone who clicked into the document while the search bar was open also ends up
there.

An entry chosen in the menu bar leads into the document with the keyboard as well, also after a dialog it opened: on
the menu's title the next space bar would open the menu again, and the one after that would pick its first entry.

Only Escape goes back to the title, and a choice while no document is open or on a touch screen.

Enter or Escape in the file's name (`useLeaveToDocument`, same file) and the balloon of a tracked change, once it is
gone with the last change at the cursor, lead into the document with the keyboard as well.

In the comments the focus stays in the column: after deleting it goes to the next card, else the one before, else to
the button that closes the comments; after an answer to its field, on a touch screen to the card
(`apps/web/src/comments/comment-focus.ts`).

Most buttons and lists around the document open nothing, so `useClickFocus` (same file, on the editor's header with
its toolbar, on the sheet tabs, the comments, the mail merge bar and the balloon of a tracked change) gives the focus
to the document after a click with the mouse; one that opens a dialog or the field for a comment leaves the focus
there.

Without that a new sheet would get another one with every space, and letters would pick another font in the list. A
list left without a choice, or with the same one, keeps the focus, because the browser does not tell the page that it
closed.

The engine also takes the focus on its own: at the end of loading (`common/text_input2.js`, `InitBrowserInputContext`)
and whenever it wants keys again (`setInterfaceEnableKeyEvents`). A modal `<dialog>` makes the page behind it inert,
but not the document in the frame, which would get what is typed unseen.

So `leaveFocusInUse` (`src/frame.ts`) makes `focus()` on the frame's elements do nothing while a modal dialog is open
over it; once that closes, the focus goes back as after any dialog.

While the document loads, `focus()` also does nothing when something else is in use: a field such as the file name
(which would be saved half typed), an open menu, or Kontext's page around the frame.

`loaded()` of the frame ends this once the document is open, because from then on menus and the toolbar give the focus
to the document on purpose.

If the dialog closes, the field is left or a menu opened with the mouse closes while the document still loads,
`useDocumentFocus` gives the document the focus once it is there, unless something else in the app has it by then
(such as the button that opened the dialog) or on a touch screen: for a PDF the engine takes it only before the pages
are there, when something may still have been in use.

In Kontext's frame, another browser tab in front looks the same as Kontext's page in use; if the document finishes
loading then, it gets the focus when the person comes back to the frame and nothing else there has it.

In Kontext's frame nothing gets the focus while the person is on Kontext's page. On a
touch screen (`pointer: coarse`) the document only gets the focus after Escape, which takes a real keyboard; otherwise
the on-screen keyboard would open. A tapped button keeps the focus there.

## Keyboard shortcuts

The engine looks up every key press in a table that is empty until its interface fills it. `document.ts` does so in
every editor as soon as the document is shown, with the defaults (`asc_resetAllShortcutTypes`, as web-apps'
`Shortcuts.js` does); only the actions in `c_oAscUnlockedShortcutActionTypes` get a key (`word/Editor/Shortcuts.js`,
which PDFs share, `slide/Editor/Shortcuts.js`, `cell/model/Shortcuts.js`).

Ctrl+F, Ctrl+H, Ctrl+P, Ctrl+S and F6 don't get there: the app takes them first (`shortcutOf`), by the letter, so not
on a keyboard set to another script, such as Cyrillic.

`src/shortcuts.ts` takes some out again or lets them rest, because the engine runs them where they are not
allowed or where it fails on them:

- **PDF:** Alt+= would put a formula on the page, whose content is to stay as it is. In a form field the engine throws
  an error on bold, alignment, indents and the like and disconnects.

  So indents, which otherwise exist only in the page's content, are gone, and the others do nothing while a form field
  is selected; they still format the text of a text box.
- **Presentation, only viewed:** Ctrl+Alt+E (€) and Ctrl+E (centered).
- **Spreadsheet, only viewed:** F9 and Shift+F9 (recalculate).

“Only viewed” is what the engine says at each key press (`canEdit`): after an error of its own it
disconnects and only shows the document, also to someone who may edit it.

## Screen reader

The engine's screen reader support (`common/workerspeech.js`) writes what the cursor passed over and what was selected
into `div#area_id_screen_reader` (`role="region"`, `aria-live="assertive"`) next to its input. `src/screen-reader.ts`
switches it with `setSpeechEnabled` (`common/apiBase.js`), from the start when `OpenOptions.screenReader` says so;
switched off, `EditorActionSpeaker.stop` has removed its callbacks.

Ctrl+Alt+Z switches it in the engine itself (`word/Editor/Shortcuts.js` `SpeechWorker`,
`cell/view/EventsController.js`, `slide/Editor/Format/Presentation.js`); a `keyup` listener then reads
`EditorActionSpeaker.isLanched`, so that `screenReader` in the store and the menu follow. Its words come from the
API's `translate` map (`OpenOptions.texts`, which the app fills from its texts in
`apps/web/src/editor/engine-texts.ts`; looked up by `translateManager.getValue`).

Right after the content is ready, the engine creates its input (`word/api.js` OpenDocument → `InitControl`); a
microtask then names it after the file and replaces its `autocomplete="extremely_off"` (`common/text_input2.js`),
which is not a valid value.
