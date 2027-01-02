import {
  type CoreState,
  convertForEngine,
  type EditorKind,
  type EngineFrame,
  type EngineWindow,
  mountEngineFrame,
  type OpenedDocument,
  type OpenOptions,
  type Store,
} from "@schreibzeug/editor-core";
import { hasPlaceholder, simplifyMergeFields } from "@schreibzeug/ooxml";
import { type RefObject, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useUser } from "../account/context";
import { expectOk } from "../api/client";
import { kindOf } from "../lib/format";
import { readScreenReader, writeScreenReader } from "../settings/screen-reader";
import { readSpellCheck } from "../settings/spell-check";
import { ENGINE_PATH, newConverter } from "./engine";
import { engineTexts } from "./engine-texts";
import type { FileActions } from "./file-menu";
import { type Unopened, whyNotOpened } from "./open-failure";
import type { OpenedFile } from "./opened-file";
import { isPhone } from "./use-mobile-view";

export type EngineEditorHandle<E extends OpenedDocument<S>, S extends CoreState> = {
  /** `hidesPictures`: ob Platzhalter für Bilder darin stehen, die sich nicht anzeigen lassen (@schreibzeug/ooxml kept-pictures.ts). */
  editor: (E & { hidesPictures: boolean }) | null;
  state: S;
  /** Warum sich die Datei nicht öffnet, in Worten für die Person. */
  failure: string | null;
  /** Nur ansehen: so geöffnet, oder weil hier nichts mehr zu ändern ist (`locked`). */
  readOnly: boolean;
  /** Die Engine ist ausgefallen (editor-core `failed`), oder die Person hat keinen Zugriff mehr. */
  locked: boolean;
};

/** Fehlt der Seite der Engine ein Skript, sagt ihr Fehler nichts über die Datei. */
const unlessIncomplete =
  ({ isComplete }: Pick<EngineFrame, "isComplete">) =>
  (error: unknown): never => {
    throw isComplete() ? error : new Error("The editor engine is missing a script.", { cause: error });
  };

/** Sagt der Engine, wenn sich ihr Platz ändert. */
const useResize = (
  container: RefObject<HTMLDivElement | null>,
  editor: Pick<OpenedDocument<CoreState>, "resize"> | null,
): void => {
  useEffect(() => {
    const host = container.current;
    if (!editor || !host) return;
    const onResize = () => editor.resize();
    window.addEventListener("resize", onResize);
    // Auch was in der Kopfzeile kommt oder geht (save-status.tsx SaveNotice, ohne Zugriff die Werkzeugleiste), ändert den Platz;
    // sonst stünde unter dem Rand, was jemand am Ende der Seite tippt. Nur die Tabelle merkt das selbst.
    const sizes = new ResizeObserver(() => editor.resize({ keepPlace: true }));
    sizes.observe(host);
    return () => {
      window.removeEventListener("resize", onResize);
      sizes.disconnect();
    };
  }, [editor, container]);
};

/**
 * Mounts the engine of one editor in the container and opens the file with it; closes both when the
 * file changes. `open` is the editor's entry point in editor-core (openWordDocument, …) and must be
 * a stable function, and so must `unopened`, what the person reads if it does not open.
 */
export const useEngineEditor = <E extends OpenedDocument<S>, S extends CoreState>(
  container: RefObject<HTMLDivElement | null>,
  { file, fileActions }: { file: OpenedFile; fileActions?: Pick<FileActions, "noAccess"> },
  kind: EditorKind,
  open: (win: EngineWindow, options: OpenOptions) => Promise<E>,
  initialState: S,
  unopened?: Unopened,
): EngineEditorHandle<E, S> => {
  const noAccess = fileActions?.noAccess ?? false;
  // Who edits: the engine shows the name at the cursor and on comments; the relay checks the id.
  const { id: userId, name: userName } = useUser();
  const [editor, setEditor] = useState<EngineEditorHandle<E, S>["editor"]>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    let cancelled = false;
    let cleanup = () => {};

    setEditor(null);
    setFailure(null);
    const converter = newConverter();
    cleanup = converter.terminate;
    const fileKind = kindOf({ kind: "file", name: file.name });
    const reading = {
      // Word's merge fields are complex fields, which the engine does not merge (merge-fields.ts).
      bytes: fileKind === "docx" ? simplifyMergeFields(file.bytes) : file.bytes,
      convert: converter.convert,
      csv: fileKind === "csv",
      openDocument: ["odt", "ods", "odp"].includes(fileKind),
    };
    // The converter and the frame load at once: x2t compiles and converts the file in its worker
    // while the frame parses sdkjs. A failure shows when the document opens with it.
    const converted = convertForEngine(reading, kind);
    const unconverted = converted.then(
      () => null,
      (reason: unknown) => reason,
    );
    mountEngineFrame(host, { kind, enginePath: ENGINE_PATH })
      .then(async (frame) => {
        cleanup = () => {
          converter.terminate();
          frame.remove();
        };
        if (cancelled) return cleanup();
        const opened = await open(frame.window, {
          ...reading,
          converted,
          title: file.name,
          user: { id: userId, name: userName },
          renderPdf: converter.renderPdf,
          applyPdfChanges: converter.applyPdfChanges,
          writePdfA: converter.writePdfA,
          mode: file.readOnly ? "view" : "edit",
          spellCheck: readSpellCheck(),
          screenReader: readScreenReader(),
          texts: engineTexts(kind),
          phone: isPhone(),
          expectReply: expectOk,
          ...(file.collaboration ? { collaboration: file.collaboration } : {}),
          ...(file.images ? { images: file.images } : {}),
        }).catch(unlessIncomplete(frame));
        const { media } = await converted;
        cleanup = () => {
          opened.close();
          converter.terminate();
          frame.remove();
        };
        if (cancelled) return cleanup();
        frame.loaded();
        setEditor({ ...opened, hidesPictures: hasPlaceholder(media) });
      })
      .catch(async (error: unknown) => {
        // Scheiterte es am Umwandeln, kennt editor-core davon nur noch den Text (document.ts `fail`).
        const cause = (await Promise.race([unconverted, null])) ?? error;
        const reason = cancelled ? null : await whyNotOpened(cause, kind, unopened);
        if (!cancelled) setFailure(reason);
      });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [container, file, kind, open, userId, userName, unopened]);

  useResize(container, editor);

  // Switched in the menu or with Strg+Alt+Z in the document: kept for the next document.
  useEffect(() => {
    if (!editor) return;
    let kept = editor.store.get().screenReader;
    return editor.store.subscribe(() => {
      const { screenReader } = editor.store.get();
      if (screenReader === kept) return;
      kept = screenReader;
      writeScreenReader(screenReader);
    });
  }, [editor]);

  const idle = useMemo<Pick<Store<S>, "get" | "subscribe">>(
    () => ({ get: () => initialState, subscribe: () => () => {} }),
    [initialState],
  );
  const store = editor?.store ?? idle;
  const state = useSyncExternalStore(store.subscribe, store.get);
  const locked = state.document.failed || noAccess;
  return { editor, state, failure, readOnly: file.readOnly || locked, locked };
};
