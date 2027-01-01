import type { SessionSave } from "@schreibzeug/files-api";
import type { FileActions } from "./file-menu";
import type { OpenedFile } from "./opened-file";

/**
 * Woraus die Datei gemacht ist, die an die Stelle der offenen kommt. Fehlt ihr etwas, scheitert das Speichern mit
 * `changed_since`: eine Änderung der Sitzung (`session`), oder eine Version, die neuer ist als die mit diesem
 * SHA-256 (`over`).
 */
export type MadeFrom = { session?: SessionSave | undefined; over?: string | undefined };

export type OnReplace = (bytes: Uint8Array, from: MadeFrom) => Promise<void>;

/** What the edit page hands every editor view. */
export type EditorViewProps = {
  file: OpenedFile;
  /** The file's id on the server, for an assistant's jobs (use-agent.tsx). */
  fileId?: string | undefined;
  /** The file's name now; it changes when someone renames it while it is open. */
  name: string;
  /**
   * Stores the saved file; the view shows "Gespeichert" once it resolves. Called by the save button
   * and on its own a few seconds after changes; keep it stable (useCallback). `session`: the shared
   * session the bytes come from and how much of its log they hold.
   */
  onSave: (bytes: Uint8Array, session?: SessionSave) => Promise<unknown>;
  /** What the "Datei" menu does with the file on the server (use-file-actions.tsx). */
  fileActions: FileActions;
  onRename?: ((name: string) => Promise<unknown>) | undefined;
  /**
   * Stores a new file beside the open one (in "Meine Dateien" when the folder is someone else's)
   * and resolves with the name it got, e.g. pages taken out of a PDF.
   */
  onCreateFile?: ((name: string, bytes: Uint8Array, type: string) => Promise<string>) | undefined;
  /**
   * Stores the bytes as the newest version and opens that version in place of what the editor
   * shows, e.g. a PDF once it is digitally signed.
   */
  onReplace?: OnReplace | undefined;
  /** Lädt die neueste gespeicherte Version. */
  loadNewest?: (() => Promise<Uint8Array>) | undefined;
  /** The folder the file is in, where pickers start; null for the top of the user's files. */
  folderId?: string | null | undefined;
};
