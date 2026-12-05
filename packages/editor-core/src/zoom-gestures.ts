import { limitZoom, type ViewCommands } from "./view";

/** Pixels one wheel notch is worth when the browser counts lines (Firefox) instead of pixels. */
const LINE_PIXELS = 16;
/** Zoom change per wheel pixel: a notch of 100 px is about 18 %, a trackpad pinch's 1 to 10 px stay fine. */
const WHEEL_SENSITIVITY = 0.002;
/** A fast spin of the wheel may not jump over the whole range in one event. */
const MAX_WHEEL_PIXELS = 200;
/** What one unit of `deltaMode` 0 (pixels), 1 (lines) and 2 (pages) is worth; a page is the most one event may do. */
const PIXELS_PER_UNIT = [1, LINE_PIXELS, MAX_WHEEL_PIXELS];

/**
 * The zoom after one Strg+wheel event: a factor from the scrolled distance, so steps feel the same
 * at 25 % and 400 %. Not rounded, so a trackpad's steps of a tenth of a percent add up; `setZoom` rounds.
 */
export const wheelZoom = (percent: number, deltaY: number, deltaMode = 0): number => {
  if (!Number.isFinite(deltaY)) return limitZoom(percent);
  const pixels = deltaY * (PIXELS_PER_UNIT[deltaMode] ?? 1);
  const limited = Math.max(-MAX_WHEEL_PIXELS, Math.min(MAX_WHEEL_PIXELS, pixels));
  return limitZoom(percent * Math.exp(-limited * WHEEL_SENSITIVITY));
};

/** The zoom for two fingers that now are `distance` apart, where they were `startDistance` at `startPercent`. */
export const pinchZoom = (startPercent: number, startDistance: number, distance: number): number =>
  startDistance > 0 ? limitZoom((startPercent * distance) / startDistance) : startPercent;

type Point = { clientX: number; clientY: number };
type Touches = ArrayLike<Point>;

const distanceOf = (touches: Touches): number => {
  const [a, b] = [touches[0], touches[1]];
  return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
};

/**
 * The zoom a wheel step starts from: the exact value of the last step while the shown zoom is still
 * the one that step set (rounded), else the shown one, as it was changed from outside (the bar, a key).
 */
const zoomMemory = (shown: () => number | null) => {
  let last: { exact: number; rounded: number } | null = null;
  return {
    current: (): number => {
      const now = shown();
      return last && now === last.rounded ? last.exact : (now ?? 100);
    },
    remember: (exact: number) => {
      last = { exact, rounded: Math.round(exact) };
    },
    forget: () => {
      last = null;
    },
  };
};

type GestureTarget = Pick<Window, "addEventListener" | "removeEventListener">;

/**
 * Strg+wheel (Cmd on a Mac; a trackpad pinch arrives the same way) zooms the document, and with
 * `pinch` so does a two-finger pinch.
 *
 * The engine only swallows Strg+wheel to keep the browser from zooming the page
 * (word/Drawing/HtmlPage.js and slide/Drawing/HtmlPage.js onMouseWhell). Two fingers it handles
 * itself in word, slide and cell: their desktop mode makes a CMobileTouchManager (word and slide
 * `initEventsMobile`, cell/api.js) whose touch pointers start a zoom mode with two fingers
 * (common/Scrolls/mobileTouchManagerBase.js, v9.3.8), so there `pinch` stays off: a second pinch
 * would zoom twice and swallow the engine's two-finger scrolling. The PDF editor skips that manager
 * (word/Drawing/HtmlPage.js: `if (!isPdfEditor()) initEventsMobile()`), so only there `pinch` is on.
 * Listeners run in the capture phase on the frame's window; a single finger and the plain wheel
 * are left alone. Nothing here focuses the engine, so no keyboard opens.
 *
 * Safari zooms the page with its own `gesture*` events, per window, so the frame's window needs
 * them stopped too (the app's window does the same, use-shortcuts.ts). On iOS that also turns off
 * the page's pinch zoom in the editor; the document zoom replaces it.
 *
 * `view`'s zoom commands are wrapped while attached: a zoom set from outside (bar, keys) makes the
 * wheel start from the shown value again, even when it rounds to the exact value remembered.
 * Returns the function that removes the listeners and the wrapping.
 */
export const attachZoomGestures = (
  win: GestureTarget,
  view: Pick<ViewCommands, "setZoom" | "zoomIn" | "zoomOut">,
  currentZoom: () => number | null,
  { pinch: withPinch }: { pinch: boolean },
): (() => void) => {
  const memory = zoomMemory(currentZoom);
  const engine = { setZoom: view.setZoom, zoomIn: view.zoomIn, zoomOut: view.zoomOut };
  const forgetting = (command: () => void) => () => {
    memory.forget();
    command();
  };
  view.setZoom = (percent) => {
    memory.forget();
    engine.setZoom(percent);
  };
  view.zoomIn = forgetting(engine.zoomIn);
  view.zoomOut = forgetting(engine.zoomOut);
  let pinch: { percent: number; distance: number } | null = null;

  const onWheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = wheelZoom(memory.current(), event.deltaY, event.deltaMode);
    memory.remember(next);
    engine.setZoom(next);
  };
  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 2) {
      pinch = null;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    pinch = { percent: currentZoom() ?? 100, distance: distanceOf(event.touches) };
  };
  const onTouchMove = (event: TouchEvent) => {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    const distance = distanceOf(event.touches);
    // Two fingers that started on one point have no distance to compare with: start again from here.
    if (pinch.distance <= 0) pinch = { percent: currentZoom() ?? 100, distance };
    else engine.setZoom(pinchZoom(pinch.percent, pinch.distance, distance));
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) pinch = null;
  };
  // A cancelled touch ends the whole gesture, whatever `touches` still lists.
  const onTouchCancel = () => {
    pinch = null;
  };

  const preventGesture = (event: Event) => event.preventDefault();

  const options = { capture: true, passive: false };
  const listeners: [string, EventListener][] = [
    ["wheel", onWheel as EventListener],
    ["gesturestart", preventGesture],
    ["gesturechange", preventGesture],
    ["gestureend", preventGesture],
    ...(withPinch
      ? ([
          ["touchstart", onTouchStart],
          ["touchmove", onTouchMove],
          ["touchend", onTouchEnd],
          ["touchcancel", onTouchCancel],
        ] as [string, EventListener][])
      : []),
  ];
  for (const [type, listener] of listeners) win.addEventListener(type, listener, options);
  return () => {
    for (const [type, listener] of listeners) win.removeEventListener(type, listener, options);
    Object.assign(view, engine);
  };
};
