import { hasUnsavedChanges, initialEditorState, openWordDocument } from "@schreibzeug/editor-core";
import { useRef, useState } from "react";
import { downloadBytes } from "../lib/download";
import { frameToWindow } from "../lib/frame-to-window";
import { m } from "../paraglide/messages";
import { SizeGrid } from "../toolbar/table-menu";
import { Toolbar } from "../toolbar/toolbar";
import { ContextMenu } from "../ui/context-menu";
import { Dialog } from "../ui/dialog";
import { clipboardHint } from "./common-menus";
import { useCursorLabels } from "./cursor-labels";
import { DocumentArea } from "./document-area";
import { EditorHeader } from "./editor-header";
import { screenReaderSwitch } from "./file-menu";
import { WORD_SHORTCUTS } from "./help-dialogs";
import { engineLeaving } from "./leave-source";
import { LinkDialog } from "./link-dialog";
import { MailMergeBar } from "./mail-merge-bar";
import { fileNameFor, MIME, savedFormatOf } from "./opened-file";
import type { EditorViewProps } from "./props";
import { RecipientsDialog } from "./recipients-dialog";
import { RevisionBalloon } from "./revision-balloon";
import { documentStatusOf } from "./save-status";
import { useAgent } from "./use-agent";
import { useArchive } from "./use-archive";
import { useCommentsPanel } from "./use-comments-panel";
import { useDocumentSave } from "./use-document-save";
import { useEInvoice } from "./use-e-invoice";
import { useEditorChrome } from "./use-editor-chrome";
import { useEngineEditor } from "./use-engine-editor";
import { openLink, useLinks } from "./use-links";
import { useMailMerge } from "./use-mail-merge";
import { useMobileView } from "./use-mobile-view";
import { type WordMenuContext, wordContextMenu, wordMenus } from "./word-menus";

type InsertTableDialogProps = {
  open: boolean;
  onClose: () => void;
  onPick: (columns: number, rows: number) => void;
};

/** „Tabelle einfügen“: ein Klick ins Raster wählt die Größe und schließt den Dialog. */
const InsertTableDialog = ({ open, onClose, onPick }: InsertTableDialogProps) => (
  <Dialog open={open} title={m.word_view_insert_table()} onClose={onClose}>
    <SizeGrid
      onPick={({ columns, rows }) => {
        onPick(columns, rows);
        onClose();
      }}
    />
  </Dialog>
);

/** A text document: title and menus, the toolbar above the page, comments beside it. */
export const WordView = ({
  file,
  fileId,
  name,
  onSave,
  fileActions,
  onRename,
  onCreateFile,
  folderId = null,
}: EditorViewProps) => {
  const container = useRef<HTMLDivElement>(null);
  const { editor, state, failure, readOnly, locked } = useEngineEditor(
    container,
    { file, fileActions },
    "word",
    openWordDocument,
    initialEditorState,
  );
  const saving = useDocumentSave(editor, state, onSave, {
    readOnly,
    channel: file.collaboration?.channel,
  });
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
    kind: "word",
    state,
    readOnly,
    save: saving.save,
    onCreateFile,
    name,
  });
  const cursorLabels = useCursorLabels(editor);
  const chrome = useEditorChrome(editor, container, name, readOnly, saving.save);
  const comments = useCommentsPanel(editor, state, file.readOnly, locked);
  const mobileView = useMobileView(editor?.mobileView ?? null);
  const [tableDialog, setTableDialog] = useState(false);
  const links = useLinks(editor, readOnly, chrome.notify);
  const eInvoice = useEInvoice(editor, name, chrome.notify);
  const mailMerge = useMailMerge({
    mailMerge: editor?.mailMerge ?? null,
    name,
    onCreateFile,
    notify: chrome.notify,
  });

  // The change at the cursor, beside it while changes are marked (not in "Endgültig" or "Original").
  const [firstRevision] = state.review.atCursor;
  const balloonAt =
    firstRevision && state.review.display === "markup" && !readOnly
      ? frameToWindow(container.current, firstRevision)
      : null;

  const download = async () => {
    const format = savedFormatOf(file.name, "docx");
    if (editor) downloadBytes((await editor.save()).bytes, fileNameFor(name, format), MIME[format]);
  };

  const context: WordMenuContext = {
    state,
    commands: editor?.commands ?? null,
    layout: editor?.layout ?? null,
    headerFooter: editor?.headerFooter ?? null,
    insert: editor?.insert ?? null,
    links: editor?.links ?? null,
    review: editor?.review ?? null,
    spelling: editor?.spelling ?? null,
    onLink: links.request,
    onOpenLink: openLink,
    view: editor?.view ?? null,
    onClipboardRefused: (action) => chrome.notify(clipboardHint(action)),
    onAddComment: comments.compose,
    onInsertTable: () => setTableDialog(true),
    commentsOpen: comments.isOpen,
    onToggleComments: comments.toggle,
    mobileView,
    onFind: chrome.searchBar.open,
    onInsertImage: chrome.insertImage,
    onNotice: chrome.notify,
    mailMerge: mailMerge.menu,
  };

  return (
    <div className="flex h-full flex-col">
      <EditorHeader
        name={name}
        format="docx"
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
        downloads={chrome.pdf ? [eInvoice.item] : []}
        menus={readOnly ? [] : wordMenus(context)}
        shortcuts={WORD_SHORTCUTS}
        screenReader={screenReaderSwitch(editor, state)}
        {...chrome.messages}
        actions={comments.button}
        toolbar={
          <Toolbar
            state={state}
            commands={editor?.commands ?? null}
            layout={editor?.layout ?? null}
            marking={editor?.marking ?? null}
            review={editor?.review ?? null}
            onAddComment={comments.compose}
            onInsertImage={chrome.insertImage}
            onInsertLink={links.request}
          />
        }
      />
      {agent.bar}
      {agent.dialog}
      {!readOnly && mailMerge.bar && <MailMergeBar {...mailMerge.bar} />}
      <div className="flex min-h-0 flex-1">
        <DocumentArea
          container={container}
          search={editor?.search ?? null}
          searchState={state.search}
          searchBar={chrome.searchBar}
          cursorLabels={cursorLabels}
        />
        {comments.panel}
      </div>
      {eInvoice.dialog}
      <RecipientsDialog
        open={mailMerge.choosing && !readOnly}
        folderId={folderId}
        onClose={mailMerge.closeChooser}
        onChoose={mailMerge.choose}
      />
      {balloonAt && editor && (
        <RevisionBalloon
          revisions={state.review.atCursor}
          x={balloonAt.x}
          y={balloonAt.y}
          commands={editor.review}
        />
      )}
      {chrome.menuAt && (
        <ContextMenu
          at={chrome.menuAt}
          label={m.word_view_context_menu()}
          groups={wordContextMenu(context)}
          onClose={chrome.closeMenu}
        />
      )}
      <LinkDialog draft={readOnly ? null : links.draft} onClose={links.close} />
      <InsertTableDialog
        open={tableDialog && !readOnly}
        onClose={() => setTableDialog(false)}
        onPick={(columns, rows) => editor?.commands.insertTable(columns, rows)}
      />
    </div>
  );
};
