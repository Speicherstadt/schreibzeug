import {
  ArrowLeft,
  Download,
  ExternalLink,
  History,
  PanelTopClose,
  PanelTopOpen,
  Save,
  Share2,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { InputError } from "../api/input-error";
import { useEmbed } from "../embed/bridge";
import { FileBadge } from "../files/file-badge";
import type { FileKind } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import type { MenuItem } from "../ui/menu";
import { type Menu, MenuBar } from "../ui/menu-bar";
import { useClickFocus } from "../ui/return-focus";
import { attachRovingToolbars } from "../ui/roving-toolbar";
import { EngineFailedNotice } from "./engine-failed-notice";
import { type FileActions, fileMenu, helpMenu, type PdfActions, type ScreenReaderSwitch } from "./file-menu";
import { FileTitle } from "./file-title";
import { AboutDialog, type Shortcut, ShortcutsDialog } from "./help-dialogs";
import { LeaveDialog } from "./leave-dialog";
import type { LeaveSource } from "./leave-source";
import { Participants } from "./participants";
import { PastingNotice } from "./pasting-notice";
import { type DocumentStatus, SaveNotice, SaveStatus } from "./save-status";
import type { ArchiveHandle } from "./use-archive";
import type { DocumentSave } from "./use-document-save";
import { useDownload } from "./use-download";
import { useLeaveAfterSave } from "./use-leave-after-save";
import { useReopen, useReopenUnused } from "./use-reopen";
import { useSaveBeforeClose } from "./use-save-before-close";

export type EditorHeaderProps = {
  name: string;
  /** The badge in front of the name. */
  format: FileKind;
  document: DocumentStatus;
  /** Why the editor could not open, if it could not. */
  failure: string | null;
  saving: DocumentSave;
  ready: boolean;
  /** Opened to look at only: no saving and no toolbar. */
  readOnly?: boolean;
  /** What the "Datei" menu does with the file on the server. */
  file: FileActions;
  onRename?: ((name: string) => Promise<unknown>) | undefined;
  /** Saves the open state as a file; when it throws, the header says why. */
  onDownload: () => unknown;
  /** A PDF of the document to download or print, where the editor can make one. */
  pdf?: PdfActions;
  /** Further formats to download in ("Datei" menu); a failure is told as with `onDownload`. */
  downloads?: MenuItem[];
  /** Saving to the server's archive ("Datei" menu), where it has one. */
  archive?: ArchiveHandle;
  /** The editor's own menus between "Datei" and "Hilfe": Bearbeiten, Ansicht, Einfügen, Format. */
  menus: Menu[];
  shortcuts: Shortcut[];
  /** The engine's screen reader support, in "Hilfe"; none in editors without it. */
  screenReader?: ScreenReaderSwitch | null;
  /** A short message for the person, e.g. when the browser refused the clipboard. */
  notice?: string | null;
  /** Was beim Verlassen noch zu speichern ist; null, solange nichts offen ist (use-leave-after-save.ts). */
  unsaved: LeaveSource | null;
  /** Buttons of this editor before the shared ones (e.g. the comments toggle). */
  actions?: ReactNode;
  /** The editor's toolbar, under the title row. */
  toolbar: ReactNode;
};

/** A button's word, kept for screen readers on a phone, where the button shows only its icon. */
export const ButtonLabel = ({ children }: { children: string }) => (
  <span className="sr-only sm:not-sr-only">{children}</span>
);

/** Je Fehler eine eigene Zeile: Teilten sie sich eine, käme der eine nach dem anderen noch einmal zur Ansage. */
const Failure = ({ id, children }: { id?: string; children: string | null | undefined }) =>
  children && (
    <p id={id} role="alert" className="m-0 text-sm text-[var(--danger)] [overflow-wrap:anywhere]">
      {children}
    </p>
  );

type FileButtonsProps = {
  ready: boolean;
  file: FileActions;
  onDownload: () => void;
};

/** What is done with the file as a whole: open in a tab of its own, versions, download, share. */
const FileButtons = ({ ready, file, onDownload }: FileButtonsProps) => {
  const { embedded } = useEmbed();
  return (
    <>
      {embedded && (
        <a
          href={window.location.pathname}
          target="_blank"
          rel="noopener"
          aria-label={m.editor_header_open_in_tab()}
          title={m.editor_header_open_in_tab()}
          className="inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
        >
          <ExternalLink size={16} />
        </a>
      )}
      {file.onShowVersions && (
        <Button variant="ghost" aria-label={m.editor_header_versions()} onClick={file.onShowVersions}>
          <History size={16} />
        </Button>
      )}
      <Button variant="ghost" aria-label={m.editor_header_download()} disabled={!ready} onClick={onDownload}>
        <Download size={16} />
      </Button>
      {file.onShare && (
        <Button variant="outline" onClick={file.onShare}>
          <Share2 size={15} />
          <ButtonLabel>{m.editor_header_share()}</ButtonLabel>
        </Button>
      )}
    </>
  );
};

const SaveButton = ({ onClick, ...state }: { disabled: boolean; busy: boolean; onClick: () => void }) => (
  <Button variant="primary" onClick={onClick} {...state}>
    <Save size={15} />
    <ButtonLabel>{m.common_save()}</ButtonLabel>
  </Button>
);

/**
 * Was die Rückfrage beim Verlassen dazu sagt (leave-dialog.tsx). Hat sich der Zugriff geändert, rät der Fehler vom
 * letzten Speichern falsch: Zum Ansehen öffnet die Datei neu, sobald die Person bleibt, vor jeder Kopie, und ohne
 * Zugriff brächte Neuladen sie nicht zurück.
 */
const leaveReason = (
  { onOnlyViewing, noAccess }: Pick<FileActions, "onOnlyViewing" | "noAccess">,
  saveFailure: string | null,
): string | null => {
  if (onOnlyViewing) return m.edit_page_only_viewing();
  return noAccess ? m.save_status_no_access_unsaved() : saveFailure;
};

/**
 * The top of every editor, as in an office suite: back, the file's name (editable in place) with
 * what happens to it, the menus under it, the buttons on the right, then the editor's toolbar.
 * On a phone the document gets the room: one row with back, name, the editor's own buttons and
 * saving, and the menus, the file's buttons and the toolbar only after a tap on "Werkzeuge".
 */
export const EditorHeader = ({
  name,
  format,
  document,
  failure,
  saving: { save, saving, failure: lastFailure },
  ready,
  readOnly = false,
  file,
  onRename,
  onDownload,
  pdf = null,
  downloads = [],
  archive,
  menus,
  shortcuts,
  screenReader = null,
  notice,
  unsaved,
  actions,
  toolbar,
}: EditorHeaderProps) => {
  const [dialog, setDialog] = useState<"shortcuts" | "about" | null>(null);
  // Bleibt anders als ein Hinweis stehen, solange der Name im Feld nicht gespeichert ist: Sonst sähe er so aus.
  const [renameError, setRenameError] = useState<InputError | null>(null);
  const downloading = useDownload(onDownload, downloads);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Every toolbar of the editor one stop for Tab, with the arrow keys inside (roving-toolbar.ts).
  const header = useRef<HTMLElement>(null);
  const clickFocus = useClickFocus();
  const { noAccess = false, onOnlyViewing, onReplaced } = file;
  // Ohne Zugriff geht nur noch, was der Browser allein kann: lesen und eine Kopie herunterladen.
  const editable = !readOnly && !noAccess;
  const source = readOnly ? null : unsaved;
  const leaving = useLeaveAfterSave(source, saving);
  useSaveBeforeClose(source, saving);
  const isHeldBack = document.failed || leaving.isLeaving;
  useReopen(onOnlyViewing, isHeldBack);
  // Was hier noch ungespeichert ist, speichert der Editor erst; lehnt der Server es ab, steht es nur noch hier.
  useReopenUnused(onReplaced, isHeldBack || saving || (!readOnly && document.modified));
  useEffect(() => (header.current ? attachRovingToolbars(header.current) : undefined), []);
  // Trat eine andere Version an ihre Stelle, nennt das den Grund: Die Antwort des Servers sagt nur, dass die Sitzung vorbei ist.
  const saveFailure = lastFailure && onReplaced ? m.edit_page_replaced_unsaved() : lastFailure;
  const statusProps = { document, failure, saving, saveFailure, readOnly, noAccess };
  const menuBar = (
    <MenuBar
      label={m.editor_header_menu()}
      menus={[
        fileMenu(file, downloading.download, pdf, ready, downloading.items, archive?.item ?? null),
        ...menus,
        helpMenu(setDialog, screenReader),
      ]}
    />
  );

  return (
    <header
      ref={header}
      {...clickFocus}
      className="flex flex-col gap-2 border-b border-[var(--border)] px-2 pt-1.5 pb-1.5 sm:px-4 sm:pt-2 sm:pb-2"
    >
      <div className="flex items-center gap-x-2 sm:flex-wrap sm:gap-x-3 sm:gap-y-2">
        <Button variant="ghost" aria-label={m.common_back()} onClick={file.onClose}>
          <ArrowLeft size={18} />
        </Button>
        <span className="hidden sm:contents">
          <FileBadge kind={format} size={32} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col sm:basis-48">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <FileTitle
              name={name}
              onRename={editable ? onRename : undefined}
              onError={setRenameError}
              error={renameError}
              errorId="rename-error"
            />
            <SaveStatus {...statusProps} />
          </div>
          <div className="hidden sm:block">{menuBar}</div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <Participants people={document.participants ?? []} />
          {actions}
          <span className="hidden items-center gap-2 sm:flex">
            <FileButtons ready={ready} file={file} onDownload={downloading.download} />
          </span>
          {/* `data-region`: F6 führt hierher, solange Menüs und Werkzeugleiste zugeklappt sind (regions.ts). */}
          <div data-region="tools" className="flex sm:hidden">
            <Button
              variant="ghost"
              aria-label={m.editor_header_tools()}
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((open) => !open)}
            >
              {toolsOpen ? <PanelTopClose size={18} /> : <PanelTopOpen size={18} />}
            </Button>
          </div>
          {editable && !document.failed && <SaveButton disabled={!ready} busy={saving} onClick={save} />}
        </div>
      </div>
      {toolsOpen && (
        <div className="flex flex-wrap items-center gap-1 sm:hidden">
          {menuBar}
          <FileButtons ready={ready} file={file} onDownload={downloading.download} />
        </div>
      )}
      <SaveNotice {...statusProps} />
      <Failure id="rename-error">{renameError?.message}</Failure>
      <Failure>{file.failure}</Failure>
      <Failure key={downloading.failure?.attempt}>{downloading.failure?.message}</Failure>
      <PastingNotice pasting={document.pasting} leaving={leaving.isLeaving && document.pasting} />
      {/* Schon vor dem Text da, sonst sagte ein Screenreader ihn oft nicht an (WCAG 4.1.3). */}
      <div role="status" data-testid="editor-notices" className="empty:sr-only">
        {notice && (
          <p data-testid="editor-notice" className="m-0 text-xs break-words text-[var(--muted-foreground)]">
            {notice}
          </p>
        )}
      </div>
      {document.failed ? (
        <EngineFailedNotice readOnly={readOnly} onDownload={onDownload} onReopen={file.onReopen} />
      ) : (
        editable && <div className={toolsOpen ? "" : "hidden sm:block"}>{toolbar}</div>
      )}
      <ShortcutsDialog open={dialog === "shortcuts"} shortcuts={shortcuts} onClose={() => setDialog(null)} />
      <AboutDialog open={dialog === "about"} onClose={() => setDialog(null)} />
      {archive?.dialog}
      <LeaveDialog
        leaving={leaving}
        reason={document.failed ? saveFailure : leaveReason(file, saveFailure)}
      />
    </header>
  );
};
