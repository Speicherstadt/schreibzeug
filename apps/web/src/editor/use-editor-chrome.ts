import type {
  AppShortcut,
  ContextMenuArea,
  ContextMenuListener,
  ContextMenuRequest,
  CoreState,
  FindCommands,
  SearchCommands,
  Store,
} from "@schreibzeug/editor-core";
import { type RefObject, useEffect, useState } from "react";
import { frameToWindow } from "../lib/frame-to-window";
import { useDocumentFocus } from "../ui/return-focus";
import { useNotice } from "../ui/use-notice";
import { moveRegion } from "./regions";
import { useInsertImage } from "./use-insert-image";
import { type LeftOutStore, useLeftOutText } from "./use-left-out-text";
import { type PasteSource, useMissingImages } from "./use-missing-images";
import { usePdf } from "./use-pdf";
import { useSearchBar } from "./use-search-bar";
import { useShortcuts } from "./use-shortcuts";
import { useStayWhileWaiting } from "./use-stay-while-waiting";

/** What an open editor offers that the parts around it use. */
export type ChromeSource = PasteSource & {
  store: LeftOutStore;
  exportPdf: (() => Promise<Uint8Array>) | null;
  onShortcut: (listener: (shortcut: AppShortcut) => void) => () => void;
  onContextMenu: (listener: ContextMenuListener) => () => void;
  insertImage: ((bytes: Uint8Array) => Promise<void>) | null;
  focus: () => void;
  search: SearchCommands | FindCommands;
};

/**
 * Ob der Frame gerade einen Tastendruck verarbeitet. Die Engine meldet das Kontextmenü noch während des
 * Ereignisses, das es öffnet, sagt aber nicht, welches das war: nach der Menütaste und Umschalt+F10
 * `keydown` (sdkjs word/Editor/Document.js, slide/Editor/Format/Presentation.js,
 * cell/view/EventsController.js), sonst ein Zeiger.
 */
const isFrameHandlingKey = (container: HTMLElement | null) =>
  container?.querySelector("iframe")?.contentWindow?.event?.type === "keydown";

const toWindow = (container: HTMLElement | null, request: ContextMenuRequest) => ({
  ...frameToWindow(container, request),
  area: request.area,
  byKeys: isFrameHandlingKey(container),
});

/**
 * The parts every editor has around its document: short messages, the search bar, PDF and print,
 * inserting an image, the keys Strg+F/H/P and F6, and where a right click asks for the context menu.
 * Someone who may only look, or whose engine failed, gets no context menu and cannot replace; Strg+S
 * then does nothing, not even the browser's own saving of the page, which would look like a copy of
 * the document. In a PDF nobody can replace, it only finds.
 */
export const useEditorChrome = (
  editor: ChromeSource | null,
  container: RefObject<HTMLDivElement | null>,
  name: string,
  readOnly: boolean,
  save: () => Promise<boolean>,
) => {
  const [notice, notify] = useNotice();
  const searchBar = useSearchBar(!readOnly && editor !== null && "replace" in editor.search);
  const pdf = usePdf(editor, name, notify);
  const insertImage = useInsertImage(editor, readOnly, notify);
  useMissingImages(editor, notify);
  const leftOut = useLeftOutText(editor?.store ?? null);
  const leaving = useStayWhileWaiting(editor?.store ?? null, save);
  const [menuAt, setMenuAt] = useState<{
    x: number;
    y: number;
    area: ContextMenuArea;
    byKeys: boolean;
  } | null>(null);

  useDocumentFocus(editor?.focus ?? null);

  useShortcuts(editor, {
    find: () => searchBar.open("find"),
    replace: () => searchBar.open("replace"),
    ...(pdf ? { print: pdf.print } : {}),
    save: readOnly ? () => {} : save,
    ...(editor
      ? {
          nextRegion: () => moveRegion(document, 1, editor.focus),
          previousRegion: () => moveRegion(document, -1, editor.focus),
        }
      : {}),
  });

  useEffect(() => {
    if (!editor || readOnly) return;
    return editor.onContextMenu((request) => setMenuAt(toWindow(container.current, request)));
  }, [editor, readOnly, container]);

  return {
    /** Was die Kopfzeile sagt (editor-header.tsx). */
    messages: { notice, leaving, leftOut },
    notify,
    searchBar,
    pdf,
    insertImage,
    menuAt: readOnly ? null : menuAt,
    closeMenu: () => setMenuAt(null),
  };
};
