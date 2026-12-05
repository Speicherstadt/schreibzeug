import { type AppShortcut, shortcutOf } from "@schreibzeug/editor-core";
import { useEffect, useRef } from "react";

export type ShortcutSource = { onShortcut: (listener: (shortcut: AppShortcut) => void) => () => void };

/**
 * Strg+F, Strg+H and Strg+P, in the document (the engine's frame tells through `onShortcut`) and
 * anywhere else in the window, instead of the browser's own search and print. Strg+wheel and the
 * Safari pinch gestures over the rest of the window do not zoom the page either; the frame is its
 * own window, where zoom-gestures.ts in editor-core does the same for the document.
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
    const keepPageZoom = (event: Event) => {
      if (event.type.startsWith("gesture") || (event as WheelEvent).ctrlKey || (event as WheelEvent).metaKey)
        event.preventDefault();
    };
    const zoomEvents = ["wheel", "gesturestart", "gesturechange", "gestureend"];
    window.addEventListener("keydown", onKey);
    for (const type of zoomEvents) window.addEventListener(type, keepPageZoom, { passive: false });
    return () => {
      stop();
      window.removeEventListener("keydown", onKey);
      for (const type of zoomEvents) window.removeEventListener(type, keepPageZoom);
    };
  }, [editor]);
};
