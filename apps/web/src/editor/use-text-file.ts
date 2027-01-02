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
const withUnsaved = (file: TextFile, unsaved: UnsavedText | null): TextFile => {
  if (!unsaved) return file;
  const { text, form, bases } = unsaved;
  const [sha256 = file.sha256, ...lostSha256] = bases;
  return { text, form, sha256, unsaved: { stored: file.text, lostSha256 } };
};

export type TextFileState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; file: TextFile };

/**
 * Loads the newest version of a text file (mit `version` diese ältere, zum Ansehen), without an editing
 * session: the text editor saves the whole file, made over the version it opened. `generation`
 * loads it anew after a restored version. `takeUnsaved` gives, once, the text that
 * a sign-in interrupted.
 */
export const useTextFile = (
  fileId: string,
  generation: number,
  version: number | undefined,
  takeUnsaved: () => UnsavedText | null,
): TextFileState => {
  const { commands } = useFiles();
  const [state, setState] = useState<TextFileState>({ status: "loading" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new generation loads the file again
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const load = async () => {
      const file = await readTextFile(commands, fileId, version);
      if (!cancelled) setState({ status: "ready", file: withUnsaved(file, takeUnsaved()) });
    };
    load().catch((error: unknown) => {
      if (!cancelled) setState({ status: "error", message: messageOf(error) });
    });
    return () => {
      cancelled = true;
    };
  }, [fileId, generation, version]);

  return state;
};

type Newer = { opening: string; count: number; file: TextFile };

/**
 * Nach einem Konflikt: lädt die neueste Fassung, während der eigene Text stehen bleibt, und tauscht erst, wenn das
 * Ergebnis aufgerufen wird. Scheitert das Laden, ist nichts verloren. `opening`: wofür sie gilt; danach gilt wieder,
 * was `useTextFile` lädt. `count` ist mit jeder Fassung ein anderer.
 */
export const useNewerText = (fileId: string, opening: string) => {
  const { commands } = useFiles();
  const [newer, setNewer] = useState<Newer | null>(null);
  const loadNewer = async () => {
    const file = await readTextFile(commands, fileId);
    return () => setNewer((last) => ({ opening, count: (last?.count ?? 0) + 1, file }));
  };
  return { newer: newer?.opening === opening ? newer : null, loadNewer };
};
