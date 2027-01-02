import type { LinkDraft } from "@schreibzeug/editor-core";
import type { FileNode } from "@schreibzeug/files-api";
import {
  ENCODING_LABEL,
  LINE_ENDING_LABEL,
  markdownHtml,
  TEXT_COMMANDS,
  type TextCommand,
  type TextEditorState,
  type TextForm,
} from "@schreibzeug/text-editor";
import {
  type RefObject,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { downloadBytes } from "../lib/download";
import type { UnsavedText } from "../lib/text-drafts";
import { m } from "../paraglide/messages";
import { SizeGrid } from "../toolbar/table-menu";
import { TextToolbar } from "../toolbar/text-toolbar";
import { Dialog } from "../ui/dialog";
import { useNotice } from "../ui/use-notice";
import { ConflictDialog } from "./conflict-dialog";
import { EditorHeader } from "./editor-header";
import { tableColumnHeading } from "./engine-texts";
import type { FileActions } from "./file-menu";
import { type LeaveSource, textLeaving } from "./leave-source";
import { LinkDialog } from "./link-dialog";
import type { DocumentStatus } from "./save-status";
import { TEXT_SHORTCUTS, textMenus } from "./text-menus";
import { useTextCopy } from "./use-text-copy";
import { useTextEditor } from "./use-text-editor";
import type { TextFile } from "./use-text-file";
import { textBytes, useTextSave } from "./use-text-save";
import { useUnsavedText } from "./use-unsaved-text";
import { useViewMode } from "./use-view-mode";
import "./text-view.css";

export type TextViewProps = {
  file: TextFile;
  name: string;
  markdown: boolean;
  readOnly: boolean;
  /** Was offen ist und wie es gespeichert wird, auch für das, was den Text gleich ersetzt (use-restore.ts). */
  openText: RefObject<LeaveSource | null>;
  /** Stores the bytes as the newest version, made over the one with that SHA-256. */
  onStore: (bytes: Uint8Array, over: string) => Promise<unknown>;
  fileActions: FileActions;
  onRename?: ((name: string) => Promise<unknown>) | undefined;
  /** Lädt die neueste Fassung; erst der Aufruf des Ergebnisses öffnet sie anstelle dieses Textes. */
  onReload: () => Promise<() => void>;
  /** Keeps these bytes as a new file (where: use-editor-page.ts createFile). */
  onCreateCopy: (bytes: Uint8Array) => Promise<FileNode>;
  /** Opens that file in place of this one. */
  onOpenCopy: (fileId: string) => Promise<void>;
  /** The editor has the text: whatever waited for it need not wait any longer. */
  onOpened: () => void;
  /** The session ended and the sign-in takes this place: what is not saved yet. */
  onSignedOut: (unsaved: UnsavedText) => void;
};

/** Die Meldungen hier sagen, dass etwas nicht gespeichert ist; wer gerade tippt, soll sie nicht verpassen. */
const NOTICE_MS = 15_000;

const MIME = { markdown: "text/markdown", plain: "text/plain" } as const;

/** Eine Textdatei hat keine Sitzung, die abreißen, und keine Engine, die ausfallen könnte. */
const textStatus = (isOpen: boolean, modified: boolean): DocumentStatus => ({
  status: isOpen ? "ready" : "loading",
  modified,
  connected: true,
  failed: false,
  pasting: false,
});

/** Where the cursor is and what the file keeps of its form: encoding and line endings. */
const StatusBar = ({
  state,
  form,
  markdown,
}: {
  state: TextEditorState;
  form: TextForm;
  markdown: boolean;
}) => (
  <footer
    data-testid="text-status"
    className="flex shrink-0 justify-end gap-5 border-t border-[var(--border)] px-4 py-1.5 text-xs text-[var(--muted-foreground)] tabular-nums"
  >
    <span>{m.text_view_position({ line: state.line, column: state.column })}</span>
    <span title={m.text_view_encoding()}>
      {ENCODING_LABEL[form.encoding]}
      {form.bom ? ` ${m.text_view_with_bom()}` : ""}
    </span>
    <span title={m.text_view_line_ending()}>{LINE_ENDING_LABEL[form.lineEnding]}</span>
    <span>{markdown ? m.text_view_markdown() : m.text_view_plain()}</span>
  </footer>
);

/** The split view's right side: the Markdown as it reads, from the same parser as the editor. */
const Preview = ({ text }: { text: string }) => {
  const deferred = useDeferredValue(text);
  const html = useMemo(() => markdownHtml(deferred), [deferred]);
  return (
    <section
      aria-label={m.text_view_preview()}
      data-testid="text-preview"
      className="text-preview min-w-0 overflow-y-auto px-8 py-6"
      // markdownHtml escapes every text and keeps only safe link targets (preview.ts).
      // biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped parts, no raw HTML
      dangerouslySetInnerHTML={{ __html: html }}
    ></section>
  );
};

/** Ein neuer Link in einer Notiz; auch auf relative Adressen und Anker wie „#abschnitt“ (docs/internals/text-internals.md). */
const noteLink = (selected: string, run: (command: TextCommand) => void): LinkDraft => ({
  link: { url: "", text: selected },
  existing: false,
  accepts: () => true,
  apply: ({ url, text }) => run(TEXT_COMMANDS.link(url, text)),
});

/** Wie groß die neue Tabelle wird. */
const TableDialog = ({
  open,
  onClose,
  run,
}: {
  open: boolean;
  onClose: () => void;
  run: (command: TextCommand) => void;
}) => (
  <Dialog open={open} title={m.text_view_insert_table()} onClose={onClose}>
    <SizeGrid
      onPick={({ columns, rows }) => {
        run(TEXT_COMMANDS.table(columns, rows, tableColumnHeading));
        onClose();
      }}
    />
  </Dialog>
);

/** Die Meldung über dem Text. Sie sagt zuerst, wenn er ohne das aufging, was auf die Anmeldung wartete. */
const useTextNotice = (file: TextFile) => {
  const [notice, notify] = useNotice(NOTICE_MS);
  useEffect(() => {
    if (file.hasLostText) notify(m.text_view_lost_text());
  }, [file, notify]);
  return [notice, notify] as const;
};

/** A Markdown note or a plain text file: title and menus, the toolbar, the text, its status. */
export const TextView = ({
  file,
  name,
  markdown,
  readOnly,
  openText,
  onStore,
  fileActions,
  onRename,
  onReload,
  onCreateCopy,
  onOpenCopy,
  onOpened,
  onSignedOut,
}: TextViewProps) => {
  const container = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useViewMode(markdown);
  const { editor, state, text, revision } = useTextEditor(container, {
    text: file.text,
    stored: file.unsaved?.stored,
    markdown,
    readOnly,
    mode,
    onSave: () => void openText.current?.save(),
  });
  const saving = useTextSave({
    editor,
    form: file.form,
    openedSha256: file.sha256,
    lostSha256: file.unsaved?.lostSha256,
    modified: { value: state.modified, revision },
    readOnly,
    store: onStore,
  });
  const discard = useUnsavedText(editor, file.form, saving, { onOpened, onSignedOut });
  const unsaved = textLeaving(editor, saving, discard);
  useImperativeHandle<LeaveSource | null, LeaveSource | null>(openText, () => unsaved);
  const [notice, notify] = useTextNotice(file);
  const [linkText, setLinkText] = useState<string | null>(null);
  const [tableDialog, setTableDialog] = useState(false);

  const run = (command: TextCommand) => editor?.run(command);
  const bytesNow = () => {
    const encoded = textBytes(editor?.text() ?? file.text, file.form);
    if (!encoded.ok) notify(encoded.message);
    return encoded.ok ? encoded.bytes : null;
  };
  const copy = useTextCopy({ editor, bytesNow, create: onCreateCopy, open: onOpenCopy, notify });
  const download = () => {
    const bytes = bytesNow();
    if (bytes) downloadBytes(bytes, name, markdown ? MIME.markdown : MIME.plain);
  };
  const context = {
    state,
    markdown,
    readOnly,
    mode,
    onMode: setMode,
    run,
    onUndo: () => editor?.undo(),
    onRedo: () => editor?.redo(),
    onFind: () => editor?.find(),
    onLink: () => setLinkText(editor?.selection() ?? ""),
    onTable: () => setTableDialog(true),
  };

  return (
    <div className="flex h-full flex-col">
      <EditorHeader
        name={name}
        format={markdown ? "md" : "txt"}
        document={textStatus(editor !== null, state.modified || saving.unsure)}
        failure={null}
        saving={saving}
        unsaved={unsaved}
        ready={editor !== null}
        readOnly={readOnly}
        file={fileActions}
        onRename={onRename}
        onDownload={download}
        menus={textMenus(context)}
        shortcuts={TEXT_SHORTCUTS}
        notice={notice === copy.outdated ? null : notice}
        // A plain text file has nothing to format; undo and redo are in "Bearbeiten".
        toolbar={markdown ? <TextToolbar {...context} disabled={editor === null} /> : null}
      />
      <div
        className={`min-h-0 flex-1 ${mode === "split" && markdown ? "grid grid-cols-2" : "flex"}`}
        data-mode={markdown ? mode : "plain"}
      >
        <div
          ref={container}
          data-testid="text-editor"
          className={`text-editor min-w-0 flex-1 overflow-hidden ${markdown ? `text-editor-${mode}` : "text-editor-plain"}`}
        />
        {markdown && mode === "split" && <Preview text={text} />}
      </div>
      <StatusBar state={state} form={file.form} markdown={markdown} />
      <ConflictDialog
        open={saving.asking}
        onClose={saving.dismiss}
        onReload={onReload}
        onSaveCopy={copy.saveCopy}
        note={copy.lacking}
      />
      <LinkDialog
        draft={linkText === null ? null : noteLink(linkText, run)}
        onClose={() => setLinkText(null)}
      />
      <TableDialog open={tableDialog} onClose={() => setTableDialog(false)} run={run} />
    </div>
  );
};
