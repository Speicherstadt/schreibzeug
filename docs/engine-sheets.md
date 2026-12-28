---
title: "Engine: sheets and slides"
description: >-
  The engine calls behind spreadsheets and presentations in Schreibzeug: filters, charts, pivot tables, CSV and the
  slide show.
---

# Spreadsheets and presentations { #engine-sheets }

For developers: the engine calls behind the spreadsheet and presentation editors.

## Spreadsheets { #spreadsheets }

`src/cell.ts` binds the spreadsheet engine (`cell/api.js`), modeled on
`spreadsheeteditor/mobile` from web-apps:

- **Formula bar.** The engine types into an input field it finds by ID in its own document (`config["id-input"]`,
  `document.getElementById`), so the formula bar belongs to the frame page
  (`engine/frame/editor/cell/main/index.html`), with the name box next to it.

  The name box shows `asc_onSelectionNameChanged` and jumps with Enter via `asc_findCell`, after
  `asc_closeCellEditor`, because the engine does not jump while a cell is edited.

  If it does not accept the formula, the focus goes back to the formula bar; a reference it does not know stays in the
  name box.

  While the engine allows no change (`canEdit`: only viewed, failed, sent away by the relay for good, or the
  connection is down), the field is `readonly` (`src/cell-focus.ts`): the engine starts no edit then, but typed text
  would stay in the field as if it had been taken over.

  If the focus is already in it when it is free again, an edit begins with the first input, not before, because it
  locks the cell for others.

  An entry open in the bar goes on while the connection is down, and the engine gets its text once the connection is
  back. In view mode the field is locked at once.
- **Leaving a cell without a connection.** While no change is allowed, the engine drops what an open cell holds as
  soon as Enter, Tab or a click leaves it (`cell/view/CellEditorView.js` `close`), and says nothing.

  `src/cell-entry.ts` wraps that `close`: if the text was changed, the cell stays open instead, as after a formula the
  engine does not accept (`callback(false)`), and the selection stays with it; a search only marks its matches
  meanwhile and scrolls to them.

  Nothing gets into the document without the relay's lock that way. Escape still drops the entry.
- **An open cell once the connection is back.** Enter and Tab are made up for, with their step to the next cell:
  without it, the next entry would overwrite the text.

  This waits until the font for text typed meanwhile has loaded, because the engine reads the bar only then.

  After a click, or if a key was pressed since (also one that opens the context menu), the cell stays open; scrolling
  does not count.
- **An open cell when the session cannot go on** ([Losing the connection](collaboration-saving.md#losing-the-connection)).

  If the relay refuses the engine, a text left with Enter or Tab goes into this copy only, which counts as unsaved;
  after that, in view mode, an open cell closes as the engine does it and drops its text.

  If the channel has given up reconnecting, there is no view mode: the cell stays open until Escape drops its text,
  and reloading the page loses it too.
- **Focus after the formula bar.** When a cell is no longer edited in the bar, or is locked, the engine gives the
  focus to `#editor_sdk` (`cell/view/WorkbookView.js` `_setEditorFocus`), which takes none.

  `src/cell-focus.ts` leads that call to the engine's input, and does the same when the sheet is clicked while the
  name box or an idle formula bar has the focus.

  Left in the bar, the next entry would be lost: editing starts there only with a `focus` event.

  The engine also remembers the bar's focus (`input.isFocused`) and forgets it only through an edit, which a locked
  cell never starts, so a `blur` without an open edit resets it.

  On a phone the field just loses the focus, so that the on-screen keyboard closes, and likewise when the focus is on
  the app's page, where it stays.

  While a cell is edited in the bar, focus on the engine's input (after a menu, or a cell tapped into a formula on a
  phone) goes back to the bar, because that input takes no characters then (`cell/api.js` `asc_IsFocus`).
- **Emojis and rare characters.** The engine turns what is typed into a cell into text one character at a time with
  `String.fromCharCode` (`cell/view/CellEditorView.js` `EnterText`), which cuts off everything above U+FFFF: 😀 became
  an unreadable character, 𠮷 a Tamil one.

  `src/cell-text.ts` hands the whole character to `_addChars` instead.
- **German regional format.** `asc_setLocale(0x0407)` before loading: decimal comma, `;` between
  function arguments. Function names stay English (`SUM`), because without a translation file the engine
  has no German names.
- **State.** `asc_onSelectionChanged` brings the active cell (`asc_CCellInfo` →
  `CellXfs`: font, colors, alignment, wrap, number format; merge state), `asc_onSheetsChanged` and
  `asc_onActiveSheetChanged` the sheet tabs, read with `asc_getWorksheetsCount`,
  `asc_getWorksheetName`, `asc_isWorksheetHidden`, `asc_getActiveWorksheetIndex`.
- **The handler list.** The engine keeps a single function per event as it is, and only several as a list.

  On opening it unregisters a callback of its own for `asc_onSelectionChanged`, which deletes the whole event if only
  one function is there (`cell/view/HandlerList.js` `remove`). An empty first callback keeps ours.

  Also, it only calls what its `asc_typeOf` calls “function”, so callbacks are never `async` functions.

| Command | Call in the engine (cell/api.js) |
|---|---|
| bold, italic, underline, strikethrough | `asc_setCellBold/Italic/Underline/Strikeout(value)` |
| font, size | `asc_setCellFontName(name)`, `asc_setCellFontSize(size)` (at most 409) |
| text color, fill | `asc_setCellTextColor(asc_CColor)`, `asc_setCellBackgroundColor(asc_CColor \| null)` |
| alignment, wrap | `asc_setCellAlign(AscCommon.align_*)`, `asc_setCellTextWrap(value)` |
| number format | `asc_setCellFormat(code)`: `General`, `#,##0.00`, `#,##0.00\ [$€-407]`, `0.00%`, `dd.mm.yyyy`, `@` |
| merge | `asc_mergeCells(c_oAscMergeOptions.Merge \| None)` |
| rows, columns | `asc_insertCells(c_oAscInsertOptions.InsertRows \| InsertColumns)`, `asc_deleteCells(…)` |
| undo, redo | `asc_Undo()`, `asc_Redo()`; state from `asc_onCanUndoChanged`, `asc_onCanRedoChanged` |
| sheets | `asc_showWorksheet(i)`, `asc_addWorksheet(name)`, `asc_renameWorksheet(name)`, `asc_deleteWorksheet()` |
| cut, copy, paste | `asc_Cut()`, `asc_Copy()`, `asc_Paste()` |
| zoom | `asc_setZoom(factor)`, `asc_getZoom()`; `asc_onZoomChanged(factor)` |
| find, replace | `asc_findText(asc_CFindOptions)` (the count), `asc_replaceText(options)`; `asc_onSetSearchCurrent`, `asc_onRenameCellTextEnd(found, replaced)` |
| PDF | `wb.calcPagesPrint()`, `wb.printSheets(pages, null).DocumentRenderer.Memory.GetData()`, like `cell/api.js` `_downloadAs` |

The menus and the context menu work as in the text editor (`apps/web/src/editor/sheet-menus.ts`). The spreadsheet's
right-click passes on the mouse event itself (`WorkbookView.js` `onContextMenu`), whose point is already in the
frame's coordinates.

Search follows web-apps (`spreadsheeteditor/main` `controller/Search.js`): values in the active sheet, “whole words”
as “whole cell”; matches are marked with `asc_selectSearchingResults`, because the spreadsheet's `asc_endFindText`
fails in this build (it calls a `_cleanFindResults` that `WorkbookView.js` lacks).

The spreadsheet has no `SetUnchangedDocument`; its “modified” flag drops as soon as the relay has the changes
(`asc_isDocumentModified`, `History.Have_Changes`).

### Sorting, filters and frozen panes { #sorting-filters-and-frozen-panes }

`src/cell-data.ts`, after the desktop editor of web-apps (`spreadsheeteditor/main` `controller/Toolbar.js`
`onSortType`, `onAutoFilter`, `onClearFilter`; `controller/ViewTab.js` `onFreeze`) and its mobile
column filter (`spreadsheeteditor/mobile` `controller/FilterOptions.jsx`):

| Command | Call in the engine (cell/api.js) |
|---|---|
| sort | `asc_sortCellsRangeExpand()`, then `asc_sortColFilter(c_oAscSortOptions.Ascending \| Descending, "", undefined, undefined, expand)` |
| filter on, off | `asc_addAutoFilter()`; `asc_changeAutoFilter(tableName, c_oAscChangeFilterOptions.filter, value)` where there are buttons or a formatted table |
| clear filter | `asc_clearFilter()` |
| freeze | `asc_freezePane()` (at the active cell, or unfreeze), `asc_freezePane(c_oAscFrozenPaneAddType.firstRow \| firstCol)` |
| filter of a column | `asc_onSetAFDialog(asc_CAutoFilterObject)`: values with `asc_getText`/`asc_getVisible`; `asc_setVisible` on each, `asc_getFilterObj().asc_setType(c_oAscAutoFilterTypes.Filters)`, `asc_applyAutoFilter(object)`; then sort with `asc_sortColFilter(order, asc_getCellId(), asc_getDisplayName())` |

- **Sorting a single column** asks Excel's question in web-apps when there is more data next to it
  (`c_oAscSelectionSortExpand.showExpandMessage`).

  Schreibzeug takes this question's default and sorts the rows along, the whole range around the selection; if someone
  else has these rows (`showLockMessage`), it sorts only the selection, which is what “Yes” does there.
- **The filter state** comes with the selection: `asc_getAutoFilterInfo()` is `true` with buttons,
  `false` where they can be added, and `null` where not; `asc_getIsApplyAutoFilter()` says whether
  a filter hides rows. The name of a formatted table is
  `asc_getFormatTableInfo().asc_getTableName()`.
- **Frozen panes** have no event: freezing waits for the lock on the range (`WorksheetView.js` `_isLockedFrozenPane`),
  in a shared session the relay's answer.

  `asc_getSheetViewSettings().asc_getIsFreezePane()` is read again shortly afterwards and on every move of the
  selection; the menu shows “Unfreeze panes” while something is frozen, like that of web-apps.
- **A column's filter** opens below its button. The button's position is relative to the grid's canvas, in
  `#ws-canvas-outer`; we add the position of this element in the frame and that of the frame in the window.

  “OK” applies the checked values; at least one stays visible.

### Charts { #charts }

`src/cell-chart.ts`, after the mobile spreadsheet editor of web-apps (`controller/add/AddChart.jsx`
`onInsertChart`, `controller/edit/EditChart.jsx` `onType`). “Insert” and the toolbar offer
column, bar, line, pie and area charts (`c_oAscChartTypeSettings` `barNormal`,
`hBarNormal`, `lineNormal`, `pie`, `areaNormal`):

- **A new chart**: `asc_getChartSettings(true)` returns the settings for the selection (`true`, without opening the
  chart editor's frame), `putType(type)`, then
  `asc_checkDataRange( c_oAscSelectionDialogType.Chart, getRange(), true, !getInColumns(), getType())`; with
  `c_oAscError.ID.No` the chart goes in with `asc_addChartDrawingObject(settings)`, too many data series
  (`MaxDataSeriesError`) or no range are reported in a message.
- **The selected chart**: with `asc_getSelectionType()` `RangeChart` (or `RangeChartText`) the
  chart is under `asc_getGraphicObjectProps()`, its settings are
  `get_ObjectValue().get_ChartProperties()`; `changeType(type)` changes it right away. The menu then checks the
  type of the selected chart.

### Dropdown lists and conditional formats { #dropdown-lists-and-conditional-formats }

`src/cell-rules.ts`, after the desktop spreadsheet editor of web-apps (`controller/DataTab.js`
`onDataValidation` with `view/DataValidationDialog.js`; `controller/Toolbar.js` for the choice of
conditional formats):

- **A dropdown list** (“Data → Dropdown list…”) is a data validation of type list.

  `asc_getDataValidationProps()` returns the selection's rule; where the selection contains several rules, it answers
  with `c_oAscError.ID.MoreOneTypeDataValidate` and is asked again with `null` (start over), otherwise with `true`
  (extend the rule).

  The values go in as `CDataFormula`, the entries joined with “;” (the German argument separator), with
  `asc_setType(List)`, `asc_setAllowBlank(true)`, `asc_setShowErrorMessage(true)`, then
  `asc_setDataValidation(props)`; type `None` removes the list. The .xlsx gets it in the form of the `x14` extension.
- **Conditional formats** (“Format”): a data bar and a green–yellow–red color scale, each the first
  preset from web-apps' choice: `asc_setCF([], [], [c_oAscCFRuleTypeSettings.dataBar | colorScale, 0])`.
  `asc_clearCF(c_oAscSelectionForCFType.selection)` removes them from the selected cells.

### Pivot tables { #pivot-tables }

`src/cell-pivot.ts`, after the desktop spreadsheet editor of web-apps (`controller/PivotTable.js`,
`view/PivotSettings.js`, `view/ValueFieldSettingsDialog.js`); the engine holds and calculates the table
(`cell/model/PivotTables.js` `CT_pivotTableDefinition`), and x2t writes it with its cache into the .xlsx
(`xl/pivotTables/`, `xl/pivotCache/`).

- **A new one** (“Insert → Pivot table…”): the dialog starts with the table around the active cell
  (`asc_getAddPivotTableOptions().asc_getRange()`), checked with
  `asc_checkDataRange( c_oAscSelectionDialogType.PivotTableData, …)`;
  `asc_insertPivotNewWorksheet(source, "Pivot<n>")` puts it on a new sheet with the first free name
  (`createSheetName`).

  Where the range has no headers, it answers nothing; the dialog says so.
- **The table at the active cell** comes with the selection: `asc_getCellInfo().asc_getPivotTableInfo()`.

  Its fields are `asc_getPivotFields()` (or the names from the source's `asc_getCacheFields()`), and the four areas
  `asc_getPageFields()`, `asc_getColumnFields()`, `asc_getRowFields()` (field indexes; `-2` is the “Values” entry as
  soon as there are two values) and `asc_getDataFields()` (`CT_DataField` with the source column, the name and
  `c_oAscDataConsolidateFunction`).

  The field list next to the grid shows them while the active cell is in a pivot table.
- **Arranging**: a checked field goes in with `asc_addField` (numbers to the values, others to the rows,
  `CT_CacheField.isSumSubtotal`), an unchecked one comes out with `asc_removeField`; `asc_moveToRowField`,
  `asc_moveToColField`, `asc_moveToPageField`, `asc_moveToDataField` move one (a value with its place among the
  values).

  Instead of dragging, each entry offers where it may go.
- **How a value is summarized**: a `CT_DataField` with `asc_setSubtotal` and `asc_setName`, applied with
  `value.asc_set(api, pivot, index, change)`.

  Values are named the way Excel names them in the interface language (in German “Summe von Betrag”, “Anzahl von …”):
  the engine fills its name pattern (`%1 of %2`) with the English function name, so the app renames every new value
  right away.
- **Refresh**, after the source has changed: `asc_refresh(api)` on the table, via
  “Data”, the context menu or the field list.
- **Labels in the interface language**: “Grand Total”, “Row Labels”, “Column Labels”, “Values”, “(All)”, “(blank)” (in
  German “Gesamtergebnis” and so on), via the `translate` map the API is created with (`OpenOptions.texts`, filled by
  `apps/web/src/editor/engine-texts.ts`; the keys are the labels from `PivotTables.js`, the way web-apps' `Main.js`
  passes them).
- The engine changes the table without changing the selection, so every command reads the state again.

### CSV files { #csv-files }

A .csv opens in the spreadsheet editor and is saved as CSV again, with the delimiter it came with (`src/csv.ts`
`detectDelimiter`: the one that most of the first lines use outside of quotes, a quoted field that continues over a
line break included, a quote in the middle of a field like `27"` quotes nothing, on a tie “;”).

The editor says once that only values are kept.

- **Reading**: x2t reads a CSV into an .xlsx, not into the binary format (that aborts with error 89), and only with
  both formats in the job (`m_nFormatFrom` 260, `m_nFormatTo` 257) as well as `m_nCsvTxtEncoding` 46 (UTF-8) and
  `m_nCsvDelimiter` (`c_oAscCsvDelimiter`: tab 1, “;” 2, “,” 4); `m_nLcid` 1031 makes it read “-4,20” and “01.10.2026”
  as a number and a date (core `X2tConverter/src/cextracttools.h`, `OOXML/Binary/Sheets/Reader/CSVReader.cpp`).

  The .xlsx then opens as usual.
- **Writing** happens in the page, not in x2t: x2t's CSV writer encodes text via ICU, which has no converter data in
  the WebAssembly build, so every character beyond ASCII came out as a single byte (`Writer/CSVWriter.cpp`
  `WriteFile`, `UnicodeConverter.cpp` `fromUnicode`).

  The values are those of the active sheet, as its cells show them, via the Document Builder API
  (`api.getJsApi().GetActiveSheet().GetUsedRange().GetText()`, `cell/apiBuilder.js`), and `encodeCsv` writes them as
  UTF-8 with a byte order mark and CR LF and quotes what contains the delimiter, a quote or a line break.

  “Download as CSV” on an .xlsx does the same with “;”.

## Presentations { #presentations }

`src/slide.ts` binds the presentation engine (`slide/api.js`), set up the way web-apps' `presentationeditor/mobile`
does it: `SetDrawingFreeze(true)` and `SetThemesPath` before loading, `SetDrawingFreeze(false)`, `zoomFitToPage()` as
soon as the document is shown.

The engine draws the slide list and the notes pane in its frame; the notes appear as soon as the document is shown
(`asc_ShowNotes(true)`, as web-apps' desktop editor does when they were not hidden), and “View → Notes” hides and
shows them. The engine does not report whether they are visible, so the command keeps that in the state.

Its own texts (empty placeholders, “click to add notes”) come from the `translate` map the API is created with
(`OpenOptions.texts`): the app passes them in the interface language (`apps/web/src/editor/engine-texts.ts`); without
them the engine shows its own English (`common/editorscommon.js` `CTranslateManager.getValue` returns the key).

In a narrow frame, such as beside the comments on a phone, the engine works out a negative width for the thumbnails
and draws them all the same (`CThumbnailsManager.onCheckUpdate` in `slide/Drawing/DrawingDocument.js`). A single pass
can then hang in drawing the text for many seconds, and it repeats, so the page stops answering.

`src/slide-thumbnails.ts` leaves out that step until there is room.

Character formatting is named and reported exactly as in the text editor, so both share
`createCharacterCommands` and `textEvents` (`put_TextPrBold`, `asc_onBold`, …).

| Command | Call in the engine (slide/api.js) | Event back |
|---|---|---|
| new slide | `AddSlide(layoutIndex)` | `asc_onCountPages`, `asc_onCurrentPage` |
| layout | `ChangeLayout(layoutIndex)`; the layouts with their images: `asc_onUpdateLayout` (`CLayoutThumbnail`) | – |
| duplicate, delete | `DublicateSlide()` (the engine's spelling), `DeleteSlide()` | `asc_onCountPages` |
| bullets, numbering | `put_ListType(0 \| 1, 1)`, end: `put_ListType(…, -1)` (`CommonController.js` `fFillBullet`) | `asc_onListType` |
| character formatting, alignment, undo | as in the text editor | as in the text editor |
| clipboard, zoom, find and replace | as in the text editor (`Copy`, `zoom`, `asc_findText`, …) | as in the text editor |
| PDF | `WordControl.m_oDrawingDocument.ToRendererPart(true, false)`: all slides, like `slide/api.js` `_downloadAs` | – |

### Shapes, themes and transitions { #shapes-designs-and-transitions }

`src/slide-design.ts`, after web-apps (`presentationeditor/mobile` `controller/add/AddShape.jsx`,
`controller/edit/EditSlide.jsx`, `lib/editor.jsx`; main `controller/Transitions.js`):

- **Shapes** (“Insert”): `AddShapeOnCurrentPage(preset)` puts a shape in the middle of the slide, selected: a text box
  (`textRect`, saved with `txBox="1"`), a rectangle (`rect`), a rounded one (`roundRect`), an ellipse, an arrow
  (`rightArrow`) and a line.

  The keys go back to the engine afterwards, so that typing fills the text box.
- **Themes** (“Design”): the engine loads the list of its themes from `themes.js` in the theme path (`SetThemesPath`,
  `g_defaultThemes`) and sends it with `asc_onInitEditorStyles` (`[editor's, document's]`, `CAscThemeInfo` with
  `get_Index`, `get_Name`); the menu names them in the interface language.

  `ChangeTheme(index)` loads `theme<index + 1>/theme.bin` and applies it to every slide. The theme in use is only
  reported via its master (`asc_onUpdateThemeIndex` with `-master - 1`), so none is checked.
- **Transitions** (“Transitions”): `SetSlideProps(props)` with a `CAscSlideTransition` from
  `c_oAscSlideTransitionTypes` and the first option each, the way web-apps' `fillEffectTypes` picks it
  (`c_oAscSlideTransitionParams`), on the selected slides; `SlideTransitionApplyToAll()` gives the current slide's
  transition to all slides.

  The selected slide's transition comes with `asc_onFocusObject` (the object of type `Slide`,
  `get_transition().get_TransitionType()`) and is checked.

The slide show is in “View” (from the beginning or from the current slide), next to the
“Present” button.

A right-click sends `CContextMenuData` as in the text editor; its type tells the slide
(`c_oAscContextMenuTypes.Main`) from the slide list (`Thumbnails`), and in the list the context menu
offers the slides first (`apps/web/src/editor/slide-menus.ts`).

New presentations come from `packages/ooxml` (`pptx.ts`): a master with the layouts
“Titelfolie”, “Titel und Inhalt”, “Nur Titel” and “Leer” (title slide, title and content, title only, blank),
a theme with Office's standard colors and Calibri, 16:9.

### Slide show { #slide-show }

“Present” (and “View → Slide show…”, from the beginning or from the current slide) shows the slides full screen, the
way web-apps' preview does (`controller/Viewport.js` `onPreviewStart`, mobile `controller/Preview.jsx`). The engine
draws the presentation into an element of its own page, `#presentation-preview` (`CDemonstrationManager.Start` in
`slide/Drawing/Transitions.js`), and handles clicks, the arrow keys, space bar and Escape there itself.

The keys reach it while the frame has the focus and, inside it, either no element (`wrapKeyboard`) or the engine's own
input (`onKeyDown` in `slide/Drawing/HtmlPage.js`) holds it; so `src/slide-show.ts` gives the focus to the frame's
window and takes it from any element there.

The app puts the frame into full screen and starts the presentation as soon as it has the size of the screen
(`StartDemonstrationFromBeginning`, `StartDemonstrationFromCurrentSlide`). Leaving full screen ends the presentation
(`EndDemonstration`), and the end of the presentation (`asc_onEndDemonstration`) leaves full screen. If you may only
view, you can present too.

- **Starting twice:** A start while a presentation runs or is starting starts nothing
  (`apps/web/src/editor/use-slide-show.ts`), because the engine listens for its keys once more with every
  start; a running presentation gets the focus back.
- **Held keys:** A key still held from “Present”, such as Enter, does nothing until it is released or another key is
  pressed, or its repeats would run through the slides.

  The same goes for the key that ends the show: Enter would add slides in the thumbnails
  (`slide/Drawing/DrawingDocument.js`), the space bar would type into the text.
- **No slides:** “Present” is disabled; the engine would return without reporting an end.
- **Tap or click on a slide:** The frame's window gets the focus, not the engine's input, which would open the
  keyboard on a touch screen (`src/frame.ts`). On a phone the tap is left to the engine, which moves no focus.
- **After the end:** The document has the focus again, unless it has moved outside the frame meanwhile, and
  except on a touch screen.
