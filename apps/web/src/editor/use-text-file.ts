import { type DecodedText, decodeText, sha256Hex } from "@schreibzeug/text-editor/codec";
import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import type { FileCommands } from "../api/files";
import type { UnsavedText } from "../lib/text-drafts";

/** A text file as the text editor opens it: its text and form, and the version it was made from. */
export type TextFile = DecodedText & {
  /** The SHA-256 of the bytes opened; a save is made over it (files-api ifMatchOf). */
  sha256: string;
  /** Text von vor einer neuen Anmeldung: was stattdessen in der Datei steht, und verlorene eigene Kopien. */
  unsaved?: { stored: string; lostSha256: string[] };
  /** Es gab solchen Text, aber die Person darf die Datei nur noch lesen und kann ihn nicht mehr speichern. */
  hasLostText?: boolean;
};

const readTextFile = async (
  commands: FileCommands,
  fileId: string,
  version?: number | undefined,
): Promise<TextFile> => {
  const bytes = await commands.content(fileId, version);
  return { ...decodeText(bytes), sha256: await sha256Hex(bytes) };
};

/** Der ungespeicherte Text über der Version, von der er ausging: Hat sie jemand ersetzt, fragt das Speichern nach. */
const withUnsaved = (file: TextFile, unsaved: UnsavedText | null, readOnly: boolean): TextFile => {
  if (!unsaved) return file;
  if (readOnly) return { ...file, hasLostText: true };
  const { text, form, bases } = unsaved;
  const [sha256 = file.sha256, ...lostSha256] = bases;
  return { text, form, sha256, unsaved: { stored: file.text, lostSha256 } };
};

export type TextFileState =
  | { status: "loading" }
  | { status: "error"; message: string }
  /** `count`: wie oft eine neuere Fassung den Text ersetzt hat, damit der Editor mit jeder neu beginnt. */
  | { status: "ready"; file: TextFile; count: number };

/**
 * Loads the newest version of a text file (mit `version` diese ältere, zum Ansehen), without an editing
 * session: the text editor saves the whole file, made over the version it opened. `generation`
 * loads it anew after a restored version. `unsavedText` gives the text that a sign-in interrupted.
 *
 * `loadNewer`, nach einem Konflikt: lädt die neueste Fassung, während der eigene Text stehen bleibt, und tauscht erst,
 * wenn das Ergebnis aufgerufen wird. Scheitert das Laden, ist nichts verloren.
 */
export const useTextFile = (
  fileId: string,
  generation: number,
  version: number | undefined,
  unsavedText: () => UnsavedText | null,
  readOnly: boolean,
): { opened: TextFileState; loadNewer: () => Promise<() => void> } => {
  const { commands } = useFiles();
  const [state, setState] = useState<TextFileState>({ status: "loading" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new generation loads the file again
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const load = async () => {
      const file = await readTextFile(commands, fileId, version);
      if (!cancelled)
        setState({ status: "ready", file: withUnsaved(file, unsavedText(), readOnly), count: 0 });
    };
    load().catch((error: unknown) => {
      if (!cancelled) setState({ status: "error", message: messageOf(error) });
    });
    return () => {
      cancelled = true;
    };
  }, [fileId, generation, version]);

  const loadNewer = async () => {
    const file = await readTextFile(commands, fileId);
    return () =>
      setState((last) => ({
        status: "ready",
        file,
        count: last.status === "ready" ? last.count + 1 : 0,
      }));
  };
  return { opened: state, loadNewer };
};
