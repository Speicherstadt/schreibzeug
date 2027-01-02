import {
  hasUnsavedChanges,
  initialPdfState,
  openPdfDocument,
  type PdfEditor,
  type PdfState,
  type SignatureCommands,
} from "@schreibzeug/editor-core";
import type { SignatureCheck } from "@schreibzeug/pdf-sign";
import { useCallback, useEffect, useRef, useState } from "react";
import { isLost } from "../api/client";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { PdfToolbar } from "../toolbar/pdf-toolbar";
import { ContextMenu } from "../ui/context-menu";
import { clipboardHint } from "./common-menus";
import { loadPdfSign, SignatureNotice } from "./digital-signature";
import { DocumentArea } from "./document-area";
import { EditorHeader } from "./editor-header";
import type { FileActions } from "./file-menu";
import { PDF_SHORTCUTS } from "./help-dialogs";
import { InvoiceCard, useEmbeddedInvoice } from "./invoice-card";
import { engineLeaving } from "./leave-source";
import { ScanNotice } from "./ocr-dialog";
import { fileNameFor, MIME } from "./opened-file";
import { type PdfMenuContext, pdfContextMenu, pdfMenus } from "./pdf-menus";
import type { EditorViewProps } from "./props";
import { documentStatusOf } from "./save-status";
import { SignatureDialog } from "./signature-dialog";
import { useArchive } from "./use-archive";
import { useCommentsPanel } from "./use-comments-panel";
import { useDigitalSigning } from "./use-digital-signing";
import { replaceUnlessFailed, useDocumentSave } from "./use-document-save";
import { useEditorChrome } from "./use-editor-chrome";
import { useEngineEditor } from "./use-engine-editor";
import { useLinkOpening } from "./use-links";
import { useOcr } from "./use-ocr";
import { usePageFiles } from "./use-page-files";
import { useSignatureRequests } from "./use-signature-requests";

/** Whether the file has a signature at all, before the signing code is loaded to check it. */
const mayBeSigned = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes).includes("/ByteRange");

/** The signatures the opened file holds, checked once it is open. */
export const useSignatureChecks = (bytes: Uint8Array): SignatureCheck[] => {
  const [checks, setChecks] = useState<SignatureCheck[]>([]);
  useEffect(() => {
    setChecks([]);
    if (!mayBeSigned(bytes)) return;
    let current = true;
    void loadPdfSign()
      .then(({ checkSignatures }) => checkSignatures(bytes))
      .then((checked) => {
        if (current) setChecks(checked);
      });
    return () => {
      current = false;
    };
  }, [bytes]);
  return checks;
};

/**
 * Die Signaturen des geöffneten PDFs, `store`, das es speichert, und `changed`, ob es seither geändert ist:
 * Im Protokoll der Sitzung steht etwas (`seen`, von allen), auch wenn es noch keine Version hält, oder die
 * gespeicherte Fassung ist nicht mehr die geöffnete; hält sie nur noch Zurückgenommenes von jemand anderem,
 * meldet das Relay `saved` -1 (editor-core session-progress.ts). Ohne Änderung gibt `savePdf` dieselben Bytes
 * zurück (pdf-saving.ts dort), und nur dann gilt eine Signatur noch für die ganze Datei (#726).
 */
const useStoredSignatures = (
  opened: Uint8Array,
  onSave: EditorViewProps["onSave"],
  { seen, saved }: PdfState["session"],
) => {
  const checks = useSignatureChecks(opened);
  // Was hier zuletzt gespeichert wurde: Das weiß dieser Tab auch, wenn das Relay nichts mehr meldet.
  const [stored, setStored] = useState<Uint8Array>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: eine neue Version beginnt ungespeichert
  useEffect(() => setStored(undefined), [opened]);
  const store = useCallback<EditorViewProps["onSave"]>(
    async (bytes, session) => {
      // Kam nur die Antwort nicht an, kann die Änderung gespeichert sein: Gültig heißt die Signatur dann nicht mehr.
      const answer = await onSave(bytes, session).catch((error: unknown) => {
        if (bytes !== opened && error instanceof Error && isLost(error)) setStored(bytes);
        throw error;
      });
      setStored(bytes);
      return answer;
    },
    [onSave, opened],
  );
  const changed = seen > 0 || (stored ? stored !== opened : saved < 0);
  return {
    store,
    checks: changed ? checks.map((check) => ({ ...check, coversWholeFile: false })) : checks,
  };
};

/** „Unterschreiben“: der Dialog zum Zeichnen; er geht zu, wenn das PDF nur noch zum Ansehen da ist. */
const useDrawnSignature = (signature: SignatureCommands | null, readOnly: boolean) => {
  const [open, setOpen] = useState(false);
  if (!signature || readOnly) return { start: null, dialog: null };
  return {
    start: () => setOpen(true),
    dialog: <SignatureDialog open={open} onClose={() => setOpen(false)} onInsert={signature.insert} />,
  };
};

/** Die Notizen neben den Seiten; `add` beginnt eine zu dieser Seite, sonst zur gelesenen. */
const useNotes = (editor: PdfEditor | null, state: PdfState, readOnly: boolean, locked: boolean) => {
  const panel = useCommentsPanel(editor, state, readOnly, locked, "page");
  const add = (page?: object) => {
    // Vor der Spalte: Sie verkleinert die Seiten, und gelesen wird dann oft eine andere.
    editor?.comments.startNote(page);
    panel.compose();
  };
  return { ...panel, add };
};

/** Das Kontextmenü; eine Notiz daraus gehört zur angeklickten Seite. */
const PageMenu = ({
  chrome: { menuAt, closeMenu },
  context,
  addNote,
}: {
  chrome: Pick<ReturnType<typeof useEditorChrome>, "menuAt" | "closeMenu">;
  context: PdfMenuContext;
  addNote: (page?: object) => void;
}) =>
  menuAt && (
    <ContextMenu
      at={menuAt}
      label={m.pdf_view_context_menu()}
      groups={pdfContextMenu({ ...context, onAddNote: () => addNote(menuAt.page) }, menuAt.area)}
      onClose={closeMenu}
    />
  );

/** Das neue Feld ist zum Tippen offen; der Fokus läge sonst noch auf dem Knopf (#226). */
const addTextBox = (editor: PdfEditor | null) => {
  editor?.commands.addTextBox();
  editor?.focus();
};

/**
 * Warum die neueste Version eine sein kann, die hier niemand sieht (use-signature-requests.tsx): Sie trat an die Stelle
 * der offenen, oder der Editor erfährt ohne Verbindung nicht, was andere speichern.
 */
const unseenOf = ({ document }: PdfState, { onReplaced }: FileActions): string | null => {
  if (onReplaced) return m.errors_signing_changed_outside();
  if (document.ended) return `${m.save_status_ended()}${m.save_status_ended_editing()}`;
  return document.connected ? null : m.save_status_reconnecting();
};

/** "Seite 1 von 2", under the pages. */
const PdfPosition = ({ state }: { state: PdfState }) => {
  const pages = Math.max(state.document.pages, 1);
  return (
    <p
      data-testid="pdf-position"
      className="m-0 border-t border-[var(--border)] px-4 py-1.5 text-xs text-[var(--muted-foreground)]"
    >
      {m.pdf_view_position({ page: Math.min(state.currentPage + 1, pages), pages })}
    </p>
  );
};

/** A PDF: title and menus, the tools above, the engine's page thumbnails and the pages below. */
export const PdfView = ({
  file,
  fileId,
  name,
  onSave,
  fileActions,
  onRename,
  onCreateFile,
  onReplace,
}: EditorViewProps) => {
  const container = useRef<HTMLDivElement>(null);
  const { editor, state, failure, readOnly, locked } = useEngineEditor(
    container,
    { file, fileActions },
    "pdf",
    openPdfDocument,
    initialPdfState,
  );
  const { store, checks } = useStoredSignatures(file.bytes, onSave, state.session);
  const saving = useDocumentSave(editor, state, store, { readOnly, busy: editor?.typing, file });
  const archive = useArchive({
    fileId,
    name,
    readOnly,
    editor,
    unsaved: hasUnsavedChanges(state),
    save: saving.save,
  });
  const chrome = useEditorChrome(editor, container, name, readOnly, saving.save);
  useLinkOpening(editor);
  const notes = useNotes(editor, state, file.readOnly, locked);
  const drawnSignature = useDrawnSignature(editor?.signature ?? null, readOnly);
  const source = { editor, bytes: file.bytes, readOnly, onReplace: replaceUnlessFailed(editor, onReplace) };
  const digitalSigning = useDigitalSigning(source);
  const invoice = useEmbeddedInvoice(file.bytes);
  const ocr = useOcr({ ...source, signed: checks.length > 0 });

  const pageFiles = usePageFiles({ pages: editor?.pages ?? null, name, onCreateFile, notify: chrome.notify });
  const requests = useSignatureRequests({
    fileId,
    name,
    editor,
    unsaved: hasUnsavedChanges(state),
    unseen: unseenOf(state, fileActions),
    save: saving.save,
  });

  const download = async () => {
    if (editor) downloadBytes((await editor.save()).bytes, fileNameFor(name, "pdf"), MIME.pdf);
  };

  const context: PdfMenuContext = {
    state,
    commands: editor?.commands ?? null,
    pages: editor?.pages ?? null,
    view: editor?.view ?? null,
    onClipboardRefused: (action) => chrome.notify(clipboardHint(action)),
    onFind: () => chrome.searchBar.open("find"),
    onAddNote: () => notes.add(),
    onAddTextBox: () => addTextBox(editor),
    onSign: drawnSignature.start,
    onSignDigitally: digitalSigning.start,
    onRequestSignatures: requests.open,
    onAppendPdf: pageFiles.append,
    onExtractPages: pageFiles.extract,
    onRecognizeText: ocr.start,
    notify: chrome.notify,
  };

  return (
    <div className="flex h-full flex-col">
      <EditorHeader
        name={name}
        format="pdf"
        document={documentStatusOf(state, saving)}
        failure={failure}
        saving={saving}
        unsaved={engineLeaving(editor, saving)}
        ready={editor !== null}
        readOnly={file.readOnly}
        file={fileActions}
        onRename={onRename}
        onDownload={download}
        pdf={chrome.pdf && { print: chrome.pdf.print, downloadPdfA: chrome.pdf.downloadPdfA }}
        archive={archive}
        menus={readOnly ? [] : pdfMenus(context)}
        shortcuts={PDF_SHORTCUTS}
        {...chrome.messages}
        actions={notes.button}
        toolbar={
          <PdfToolbar
            state={state}
            commands={editor?.commands ?? null}
            pages={editor?.pages ?? null}
            onAddNote={context.onAddNote}
            onAddTextBox={context.onAddTextBox}
            onSign={drawnSignature.start}
            notify={chrome.notify}
          />
        }
      />
      <SignatureNotice checks={checks} modified={state.document.modified} />
      {invoice && <InvoiceCard embedded={invoice} />}
      {ocr.scanned && <ScanNotice onRecognize={ocr.start} />}
      <div className="flex min-h-0 flex-1">
        <DocumentArea
          container={container}
          search={editor?.search ?? null}
          searchState={state.search}
          searchBar={chrome.searchBar}
        />
        {notes.panel}
      </div>
      <PdfPosition state={state} />
      {pageFiles.input}
      {ocr.dialog}
      {digitalSigning.dialog}
      {requests.dialog}
      {drawnSignature.dialog}
      <PageMenu chrome={chrome} context={context} addNote={notes.add} />
    </div>
  );
};
