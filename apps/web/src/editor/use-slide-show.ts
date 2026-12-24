import type { SlideShow } from "@schreibzeug/editor-core";
import { type RefObject, useEffect, useRef } from "react";

type ShowSource = { slideShow: SlideShow; resize: () => void };

/** Two frames: the browser has given the frame the screen's size by then. */
const nextLayout = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/**
 * The slide show full screen: the engine's frame goes full screen first and the show starts once
 * it has the screen's size, as web-apps starts it after the window resized (controller/Viewport.js
 * onPreviewStart). Leaving full screen (Escape in the browser) ends the show, and the end of the
 * show (Escape or a click after the last slide, in the engine) leaves full screen.
 * A second start while one runs or is under way starts nothing: the engine listens for its keys once
 * more with every start (sdkjs slide/Drawing/Transitions.js Start → wrapKeyboard), so after a double
 * click each key went two slides on (#337). Without full screen the button stays in reach and takes
 * the focus; the running show gets it back, through the frame's window as at the start, since the engine's
 * input would open the keyboard on a touch screen.
 */
export const useSlideShow = (
  editor: ShowSource | null,
  container: RefObject<HTMLDivElement | null>,
  running: boolean,
) => {
  const starting = useRef(false);

  useEffect(() => {
    if (!editor) return;
    const onChange = () => {
      editor.resize();
      if (!document.fullscreenElement && running) editor.slideShow.end();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [editor, running]);

  useEffect(() => {
    if (!running && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, [running]);

  if (!editor) return null;
  return async (from: "current" | "beginning") => {
    if (starting.current) return;
    const frame = container.current?.querySelector("iframe");
    if (running) return frame?.contentWindow?.focus();
    starting.current = true;
    try {
      // Without full screen (a browser that refuses it or has none for frames) the show fills the editor's area.
      await frame?.requestFullscreen?.().catch(() => {});
      await nextLayout();
      editor.resize();
      editor.slideShow.start(from);
    } finally {
      starting.current = false;
    }
  };
};
