import {
  hasUnsavedChanges,
  initialSheetState,
  isOnSheet,
  openSheetDocument,
  type SheetEditor,
} from "@schreibzeug/editor-core";
import { useEffect, useRef, useState } from "react";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { ColumnFilter, useColumnFilter } from "../sheets/column-filter";
import { DropdownDialog } from "../sheets/dropdown-dialog";
import { PivotDialog } from "../sheets/pivot-dialog";
import { PivotPanel } from "../sheets/pivot-panel";
import { SheetTabs, useSheetChanges } from "../sheets/sheet-tabs";
import { SheetToolbar } from "../toolbar/sheet-toolbar";
import { ContextMenu } from "../ui/context-menu";
import { clipboardHint } from "./common-menus";
import { DocumentArea } from "./document-area";
import { EditorHeader } from "./editor-header";
import { screenReaderSwitch } from "./file-menu";
import { SHEET_SHORTCUTS } from "./help-dialogs";
import { engineLeaving } from "./leave-source";
import { fileNameFor, MIME, savedFormatOf } from "./opened-file";
import type { EditorViewProps } from "./props";
import { documentStatusOf } from "./save-status";
import {
  CHART_FAILURES,
  chartItems,
  type SheetMenuContext,
  sheetContextMenu,
  sheetMenus,
} from "./sheet-menus";
import { useAgent } from "./use-agent";
import { useArchive } from "./use-archive";
import { useCommentsPanel } from "./use-comments-panel";
import { useDocumentSave } from "./use-document-save";
import { useEditorChrome } from "./use-editor-chrome";
import { useEngineEditor } from "./use-engine-editor";

/** Der Filter einer Spalte, neben ihrem Knopf, solange er offen ist. */
const OpenColumnFilter = ({ filter: { open, close } }: { filter: ReturnType<typeof useColumnFilter> }) =>
  open && <ColumnFilter request={open.request} x={open.x} y={open.y} onClose={close} />;

/** Der Dialog für eine neue Pivot-Tabelle. */
const NewPivot = ({ editor, onClose }: { editor: SheetEditor | null; onClose: () => void }) =>
  editor && <PivotDialog pivots={editor.pivots} onClose={onClose} />;

/** Was die Tabelle von selbst sagt; `isCsv`: Sie wird als CSV bearbeitet. */
const useSheetNotices = (editor: SheetEditor | null, isCsv: boolean, notify: (message: string) => void) => {
  // What a CSV keeps, said once it is open, as Excel warns when saving one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per opened editor
  useEffect(() => {
    if (editor && isCsv) notify(m.sheet_view_csv_notice());
  }, [editor]);
  useEffect(() => editor?.onUndoRefused(() => notify(m.sheet_view_undo_refused())), [editor, notify]);
};

/** A spreadsheet: title and menus, the toolbar above the grid (with the formula bar), the sheets below. */
export const SheetView = ({
  file,
  fileId,
  name,
  onSave,
  fileActions,
  onRename,
  onCreateFile,
}: EditorViewProps) => {
  const container = useRef<HTMLDivElement>(null);
  const { editor, state, failure, readOnly, locked } = useEngineEditor(
    container,
    { file, fileActions },
    "cell",
    openSheetDocument,
    initialSheetState,
  );
  const saving = useDocumentSave(editor, state, onSave, { readOnly, busy: editor?.copyLacks, file });
  const archive = useArchive({
    fileId,
    name,
    readOnly,
    editor,
    unsaved: hasUnsavedChanges(state),
    save: saving.save,
  });
  const agent = useAgent({
    fileId,
    editor,
    kind: "cell",
    state,
    readOnly,
    save: saving.save,
    onCreateFile,
    name,
  });
  const chrome = useEditorChrome(editor, container, name, readOnly, saving.save);
  // The comments of the sheet shown, as web-apps filters them (common/mobile Comments.jsx onFilterChange).
  const sheetId = state.sheets[state.activeSheet]?.id;
  const sheetComments = {
    comments: state.comments.filter((comment) => sheetId !== undefined && isOnSheet(comment, sheetId)),
    activeComments: state.activeComments,
  };
  const comments = useCommentsPanel(editor, sheetComments, file.readOnly, locked, "cell");
  const sheetChanges = useSheetChanges(editor?.sheets ?? null, chrome.notify);
  const filter = useColumnFilter(editor, container, readOnly);
  // The dropdown dialog with the selection's list when it opened; undefined while closed.
  const [dropdown, setDropdown] = useState<string[] | null | undefined>(undefined);
  const [pivotDialog, setPivotDialog] = useState(false);
  // The field list shows while the active cell is in a pivot table, unless closed there.
  const { pivot } = state.data;
  const [pivotPanelClosed, setPivotPanelClosed] = useState(false);
  const inPivot = pivot !== null;
  useEffect(() => {
    if (!inPivot) setPivotPanelClosed(false);
  }, [inPivot]);

  // A CSV stays one: it is saved and downloaded as the file it is (csv.ts).
  const format = savedFormatOf(file.name, "xlsx");
  const download = async () => {
    if (editor) downloadBytes((await editor.save()).bytes, fileNameFor(name, format), MIME[format]);
  };
  const downloadCsv = async () => {
    if (editor) downloadBytes(await editor.exportAs("csv"), fileNameFor(name, "csv"), MIME.csv);
  };
  useSheetNotices(editor, format === "csv" && !readOnly, chrome.notify);

  const context: SheetMenuContext = {
    state,
    commands: editor?.commands ?? null,
    addSheet: sheetChanges.add,
    data: editor?.data ?? null,
    charts: editor?.charts ?? null,
    rules: editor?.rules ?? null,
    pivots: editor?.pivots ?? null,
    onInsertPivot: () => setPivotDialog(true),
    onDropdown: () => editor && setDropdown(editor.rules.dropdown()),
    onChartFailure: (failure) => chrome.notify(CHART_FAILURES[failure]),
    view: editor?.view ?? null,
    onClipboardRefused: (action) => chrome.notify(clipboardHint(action)),
    onFind: chrome.searchBar.open,
    onInsertImage: chrome.insertImage,
    onAddComment: comments.compose,
  };

  return (
    <div className="flex h-full flex-col">
      <EditorHeader
        name={name}
        format="xlsx"
        document={documentStatusOf(state, saving)}
        failure={failure}
        saving={saving}
        unsaved={engineLeaving(editor, saving)}
        ready={editor !== null}
        readOnly={file.readOnly}
        file={fileActions}
        onRename={onRename}
        onDownload={download}
        pdf={chrome.pdf}
        archive={archive}
        downloads={format !== "csv" ? [{ label: m.sheet_view_download_csv(), onSelect: downloadCsv }] : []}
        menus={readOnly ? [] : sheetMenus(context)}
        shortcuts={SHEET_SHORTCUTS}
        screenReader={screenReaderSwitch(editor, state)}
        {...chrome.messages}
        actions={comments.button}
        toolbar={
          <SheetToolbar
            state={state}
            commands={editor?.commands ?? null}
            data={editor?.data ?? null}
            chartItems={chartItems(context, readOnly || state.status !== "ready")}
          />
        }
      />
      {agent.bar}
      {agent.dialog}
      <div className="flex min-h-0 flex-1">
        <DocumentArea
          container={container}
          search={editor?.search ?? null}
          searchState={state.search}
          searchBar={chrome.searchBar}
        />
        {pivot && editor && !readOnly && !pivotPanelClosed && (
          <PivotPanel pivot={pivot} pivots={editor.pivots} onClose={() => setPivotPanelClosed(true)} />
        )}
        {comments.panel}
      </div>
      <SheetTabs state={state} changes={sheetChanges} readOnly={readOnly} />
      {dropdown !== undefined && editor && !readOnly && (
        <DropdownDialog values={dropdown} rules={editor.rules} onClose={() => setDropdown(undefined)} />
      )}
      {pivotDialog && !readOnly && <NewPivot editor={editor} onClose={() => setPivotDialog(false)} />}
      {!readOnly && <OpenColumnFilter filter={filter} />}
      {chrome.menuAt && (
        <ContextMenu
          at={chrome.menuAt}
          label={m.sheet_view_context_menu()}
          groups={sheetContextMenu(context)}
          onClose={chrome.closeMenu}
        />
      )}
    </div>
  );
};
