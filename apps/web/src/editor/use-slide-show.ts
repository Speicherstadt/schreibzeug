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
 * A second start while one runs or is under way is ignored: the engine listens for its keys once
 * more with every start (sdkjs slide/Drawing/Transitions.js Start → wrapKeyboard), so after a double
 * click each key went two slides on (#337).
 */
export const useSlideShow = (
  editor: ShowSource | null,
  container: RefObject<HTMLDivElement | null>,
  running: boolean,
) => {
  const starting = useRef(false);
  const isRunning = useRef(running);
  isRunning.current = running;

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
    if (starting.current || isRunning.current) return;
    starting.current = true;
    const frame = container.current?.querySelector("iframe");
    // Without full screen (a browser that refuses it) the show fills the editor's area.
    await frame?.requestFullscreen().catch(() => {});
    await nextLayout();
    editor.resize();
    editor.slideShow.start(from);
    starting.current = false;
  };
};
