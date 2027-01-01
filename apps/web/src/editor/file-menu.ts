import type { CoreState, OpenedDocument } from "@schreibzeug/editor-core";
import type { BlankFormat } from "@schreibzeug/files-api";
import { NEW_FILE_GROUPS, NEW_FILES } from "../files/new-files";
import { keys } from "../lib/keys";
import { m } from "../paraglide/messages";
import { readScreenReader } from "../settings/screen-reader";
import type { MenuItem } from "../ui/menu";
import type { Menu } from "../ui/menu-bar";

/**
 * What the "Datei" menu does with the file on the server. The edit page provides these
 * (use-file-actions.tsx); an action that is absent is not offered, e.g. sharing to anyone but
 * the owner.
 */
export type FileActions = {
  /** Opens the name dialog for a new file of this format, in a new tab. */
  onNew: (format: BlankFormat) => void;
  /** Absent where a copy would not be of what is on screen (an older version). */
  onCopy?: (() => void) | undefined;
  /** Warum die Kopie scheiterte, für einige Sekunden; die Kopfzeile zeigt es. */
  failure?: string | null;
  /** Die Person darf die Datei nicht mehr öffnen; die Kopfzeile sagt es. */
  noAccess?: boolean;
  /** Gesetzt, sobald die Person die offene Datei nur noch ansehen darf: öffnet sie so neu. */
  onOnlyViewing?: (() => void) | undefined;
  /** Gesetzt, sobald eine andere Version an der Stelle der offenen steht: öffnet sie. */
  onReplaced?: (() => void) | undefined;
  onShare?: (() => void) | undefined;
  onShowVersions?: (() => void) | undefined;
  /** Opens the file again in place, after the engine failed; not in the menu. */
  onReopen: () => void;
  onClose: () => void;
};

/** Eine Kopie wäre die der neuesten Version, nicht der angezeigten: in der Versionsansicht keine. */
export const withoutCopy = (actions: FileActions): FileActions => ({ ...actions, onCopy: undefined });

/** Ohne Zugriff auf die Datei lehnt der Server ab, was sonst mit ihr geht. */
export const withoutAccess = (actions: FileActions): FileActions => ({
  ...withoutCopy(actions),
  onShare: undefined,
  onShowVersions: undefined,
  noAccess: true,
});

/**
 * What the open document offers besides the file itself: a PDF to download or print, and a PDF/A
 * for archiving. A PDF needs no second PDF to download.
 */
export type PdfActions = { download?: () => void; downloadPdfA: () => void; print: () => void } | null;

/**
 * The "Datei" menu, the same in every editor; `download` saves the open state as a file, `pdf`
 * makes a PDF of it where the editor can. While the document loads (`ready` false), what needs it is there but
 * disabled: The menu may be open when loading ends, and no entry may move under the pointer then.
 */
export const fileMenu = (
  actions: FileActions,
  download: () => void,
  pdf: PdfActions,
  ready: boolean,
  /** Further formats to download in, e.g. a spreadsheet as CSV. */
  downloads: MenuItem[] = [],
  /** "Im Archiv ablegen …", where the server has an archive (use-archive.tsx). */
  archive: MenuItem | null = null,
): Menu => ({
  label: m.common_file(),
  groups: [
    ...NEW_FILE_GROUPS.map((group) =>
      group.map((format) => ({ label: NEW_FILES[format].title, onSelect: () => actions.onNew(format) })),
    ),
    [
      ...(actions.onCopy ? [{ label: m.file_menu_make_copy(), onSelect: actions.onCopy }] : []),
      { label: m.file_menu_download(), onSelect: download, disabled: !ready },
      ...downloads.map((item) => ({ ...item, disabled: item.disabled || !ready })),
      ...(pdf?.download
        ? [{ label: m.file_menu_download_pdf(), onSelect: pdf.download, disabled: !ready }]
        : []),
      ...(pdf ? [{ label: m.file_menu_download_pdfa(), onSelect: pdf.downloadPdfA, disabled: !ready }] : []),
      ...(pdf
        ? [{ label: m.common_print(), shortcut: keys("Ctrl+P"), onSelect: pdf.print, disabled: !ready }]
        : []),
      ...(archive ? [{ ...archive, disabled: archive.disabled || !ready }] : []),
    ],
    [
      ...(actions.onShare ? [{ label: m.file_menu_share(), onSelect: actions.onShare }] : []),
      ...(actions.onShowVersions
        ? [{ label: m.file_menu_versions(), onSelect: actions.onShowVersions }]
        : []),
    ],
    [{ label: m.common_close(), onSelect: actions.onClose }],
  ],
});

/** The engine reading the document out to a screen reader, where the editor has it; no `set` while it loads. */
export type ScreenReaderSwitch = { on: boolean; set: ((on: boolean) => void) | null };

export const screenReaderSwitch = (
  editor: Pick<OpenedDocument<CoreState>, "setScreenReader"> | null,
  state: Pick<CoreState, "screenReader">,
): ScreenReaderSwitch => ({
  // Beim Laden weiß der Editor es noch nicht, die Einstellung des Browsers schon.
  on: editor ? state.screenReader : readScreenReader(),
  set: editor?.setScreenReader ?? null,
});

/** The "Hilfe" menu, with the screen reader switch where the editor has one (also Strg+Alt+Z). */
export const helpMenu = (
  open: (dialog: "shortcuts" | "about") => void,
  screenReader: ScreenReaderSwitch | null = null,
): Menu => ({
  label: m.common_help(),
  groups: [
    [
      { label: m.file_menu_shortcuts(), onSelect: () => open("shortcuts") },
      ...(screenReader
        ? [
            {
              label: m.file_menu_screen_reader(),
              shortcut: keys("Ctrl+Alt+Z"),
              checked: screenReader.on,
              disabled: screenReader.set === null,
              onSelect: () => screenReader.set?.(!screenReader.on),
            },
          ]
        : []),
      { label: m.file_menu_about(), onSelect: () => open("about") },
    ],
  ],
});
