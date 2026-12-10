import { hasUnsavedChanges, initialSlideState, openPresentation } from "@schreibzeug/editor-core";
import { Presentation } from "lucide-react";
import { useRef } from "react";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { SlideToolbar } from "../toolbar/slide-toolbar";
import { Button } from "../ui/button";
import { ContextMenu } from "../ui/context-menu";
import { clipboardHint } from "./common-menus";
import { DocumentArea } from "./document-area";
import { ButtonLabel, EditorHeader } from "./editor-header";
import { screenReaderSwitch } from "./file-menu";
import { SLIDE_SHORTCUTS } from "./help-dialogs";
import { fileNameFor, MIME, savedFormatOf } from "./opened-file";
import type { EditorViewProps } from "./props";
import { documentStatusOf } from "./save-status";
import { type SlideMenuContext, slideContextMenu, slideMenus } from "./slide-menus";
import { useAgent } from "./use-agent";
import { useArchive } from "./use-archive";
import { useCommentsPanel } from "./use-comments-panel";
import { useDocumentSave } from "./use-document-save";
import { useEditorChrome } from "./use-editor-chrome";
import { useEngineEditor } from "./use-engine-editor";
import { useSlideShow } from "./use-slide-show";

/** A presentation: title and menus, the toolbar above, the engine's slide list and the slide below. */
export const SlideView = ({
  file,
  fileId,
  name,
  onSave,
  fileActions,
  onRename,
  onCreateFile,
}: EditorViewProps) => {
  const container = useRef<HTMLDivElement>(null);
  const { editor, state, failure } = useEngineEditor(
    container,
    file,
    "slide",
    openPresentation,
    initialSlideState,
  );
  const saving = useDocumentSave(editor, state, onSave, file.readOnly);
  const archive = useArchive({
    fileId,
    name,
    readOnly: file.readOnly,
    editor,
    unsaved: hasUnsavedChanges(state),
    save: saving.save,
  });
  const agent = useAgent({
    fileId,
    editor,
    kind: "slide",
    state,
    readOnly: file.readOnly,
    save: saving.save,
    onCreateFile,
    name,
  });
  const chrome = useEditorChrome(editor, container, name, file.readOnly, () => void saving.save());
  const present = useSlideShow(editor, container, state.show.running);
  const comments = useCommentsPanel(editor, state, file.readOnly, "slide");

  const download = async () => {
    const format = savedFormatOf(file.name, "pptx");
    if (editor) downloadBytes((await editor.save()).bytes, fileNameFor(name, format), MIME[format]);
  };

  const context: SlideMenuContext = {
    state,
    commands: editor?.commands ?? null,
    design: editor?.design ?? null,
    view: editor?.view ?? null,
    spelling: editor?.spelling ?? null,
    onClipboardRefused: (action) => chrome.notify(clipboardHint(action)),
    onFind: chrome.searchBar.open,
    onInsertImage: chrome.insertImage,
    onPresent: present,
    onAddComment: comments.compose,
  };

  return (
    <div className="flex h-full flex-col">
      <EditorHeader
        name={name}
        format="pptx"
        document={documentStatusOf(state)}
        participants={state.participants}
        failure={failure}
        saving={saving}
        ready={editor !== null}
        readOnly={file.readOnly}
        file={fileActions}
        onRename={onRename}
        onDownload={download}
        pdf={chrome.pdf}
        archive={archive}
        menus={file.readOnly ? [] : slideMenus(context)}
        shortcuts={SLIDE_SHORTCUTS}
        screenReader={screenReaderSwitch(editor, state)}
        notice={chrome.notice}
        actions={
          <>
            {comments.button}
            <Button variant="outline" disabled={!present} onClick={() => void present?.("beginning")}>
              <Presentation size={16} />
              <ButtonLabel>{m.slide_view_present()}</ButtonLabel>
            </Button>
          </>
        }
        toolbar={<SlideToolbar state={state} commands={editor?.commands ?? null} />}
      />
      {agent.bar}
      {agent.dialog}
      <div className="flex min-h-0 flex-1">
        <DocumentArea
          container={container}
          search={editor?.search ?? null}
          searchState={state.search}
          searchBar={chrome.searchBar}
          readOnly={file.readOnly}
        />
        {comments.panel}
      </div>
      <p
        data-testid="slide-position"
        className="m-0 border-t border-[var(--border)] px-4 py-1.5 text-xs text-[var(--muted-foreground)]"
      >
        {m.slide_view_position({
          current: Math.min(state.currentSlide + 1, Math.max(state.document.pages, 1)),
          total: Math.max(state.document.pages, 1),
        })}
      </p>
      {chrome.menuAt && (
        <ContextMenu
          x={chrome.menuAt.x}
          y={chrome.menuAt.y}
          label={m.slide_view_context_menu()}
          groups={slideContextMenu(context, chrome.menuAt.area)}
          onClose={chrome.closeMenu}
        />
      )}
    </div>
  );
};
