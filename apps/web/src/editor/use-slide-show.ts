import type { SlideShow } from "@schreibzeug/editor-core";
import { type RefObject, useEffect, useRef } from "react";
import { isTouchScreen } from "../ui/return-focus";

type ShowSource = { slideShow: SlideShow; resize: () => void; focus: () => void };

/** Two frames: the browser has given the frame the screen's size by then. */
const nextLayout = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/**
 * Verschluckt die Wiederholungen der Taste, die beim Start oder am Ende schon gedrückt war: Enter hieße in
 * der Vorführung „nächste Folie“ und liefe bis ans Ende durch (#395), danach legte es in der Folienleiste
 * Folien an (sdkjs slide/Drawing/DrawingDocument.js), und die Leertaste
 * schriebe in den Text. Loslassen oder eine neue Taste beendet es.
 */
const ignoreHeldKey = (win: Window) => {
  const held = new AbortController();
  const options = { capture: true, signal: held.signal };
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  win.addEventListener("keydown", (event) => (event.repeat ? swallow(event) : held.abort()), options);
  // Die Engine endet schon beim `keydown`; das `keypress` desselben Drucks käme sonst ins Dokument.
  win.addEventListener("keypress", swallow, options);
  win.addEventListener("keyup", () => held.abort(), options);
};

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
 * Ohne Folien gibt es nichts zu starten (null): Die Engine kehrte zurück, ohne das Ende zu melden, und
 * die leere Fläche bliebe über dem Editor.
 */
export const useSlideShow = (
  editor: ShowSource | null,
  container: RefObject<HTMLDivElement | null>,
  running: boolean,
  hasSlides: boolean,
) => {
  const starting = useRef(false);
  const wasRunning = useRef(false);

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

  // Nach dem Ende hat nur noch der Frame den Fokus, und die Tasten kämen nicht ins Dokument. Wer ihn
  // inzwischen woanders hat, behält ihn.
  useEffect(() => {
    if (running) wasRunning.current = true;
    else if (wasRunning.current) {
      wasRunning.current = false;
      const frame = container.current?.querySelector("iframe");
      if (!frame || document.activeElement !== frame || isTouchScreen()) return;
      if (frame.contentWindow) ignoreHeldKey(frame.contentWindow);
      editor?.focus();
    }
  }, [editor, running, container]);

  if (!editor || !hasSlides) return null;
  return async (from: "current" | "beginning") => {
    if (starting.current) return;
    const frame = container.current?.querySelector("iframe");
    // Auch wenn sie schon läuft: Mit dem Fokus gehen die Wiederholungen an sie.
    if (frame?.contentWindow) ignoreHeldKey(frame.contentWindow);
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
