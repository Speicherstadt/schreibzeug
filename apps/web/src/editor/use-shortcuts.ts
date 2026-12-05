import { type AppShortcut, shortcutOf } from "@schreibzeug/editor-core";
import { useEffect, useRef } from "react";

export type ShortcutSource = { onShortcut: (listener: (shortcut: AppShortcut) => void) => () => void };

/**
 * Strg+F, Strg+H and Strg+P, in the document (the engine's frame tells through `onShortcut`) and
 * anywhere else in the window, instead of the browser's own search and print. Strg+wheel over the
 * rest of the window does not zoom the page either; the frame is its own window, where
 * zoom-gestures.ts in editor-core does the same for the document. Safari's pinch gestures stay free
 * here, so the interface can still be enlarged on iOS (WCAG 1.4.4).
 */
export const useShortcuts = (
  editor: ShortcutSource | null,
  handlers: Partial<Record<AppShortcut, () => void>>,
) => {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (!editor) return;
    const run = (shortcut: AppShortcut) => latest.current[shortcut]?.();
    const stop = editor.onShortcut(run);
    const onKey = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, true); // outside the frame there is no en dash to leave to the engine
      if (!shortcut || !latest.current[shortcut]) return;
      event.preventDefault();
      run(shortcut);
    };
    const keepPageZoom = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", keepPageZoom, { passive: false });
    return () => {
      stop();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", keepPageZoom);
    };
  }, [editor]);
};
