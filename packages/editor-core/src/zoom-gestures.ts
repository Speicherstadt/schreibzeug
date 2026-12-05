import { clampZoom, type ViewCommands } from "./view";

/** Pixels one wheel notch is worth when the browser counts lines (Firefox) instead of pixels. */
const LINE_PIXELS = 16;
/** Zoom change per wheel pixel: a notch of 100 px is about 18 %, a trackpad pinch's 1 to 10 px stay fine. */
const WHEEL_SENSITIVITY = 0.002;
/** A fast spin of the wheel may not jump over the whole range in one event. */
const MAX_WHEEL_PIXELS = 200;

/** The zoom after one Strg+wheel event: a factor from the scrolled distance, so steps feel the same at 25 % and 400 %. */
export const wheelZoom = (percent: number, deltaY: number, deltaMode = 0): number => {
  const pixels = deltaMode === 0 ? deltaY : deltaY * LINE_PIXELS;
  const limited = Math.max(-MAX_WHEEL_PIXELS, Math.min(MAX_WHEEL_PIXELS, pixels));
  return clampZoom(percent * Math.exp(-limited * WHEEL_SENSITIVITY));
};

/** The zoom for two fingers that now are `distance` apart, where they were `startDistance` at `startPercent`. */
export const pinchZoom = (startPercent: number, startDistance: number, distance: number): number =>
  startDistance > 0 ? clampZoom((startPercent * distance) / startDistance) : startPercent;

type Point = { clientX: number; clientY: number };
type Touches = ArrayLike<Point>;

const distanceOf = (touches: Touches): number => {
  const [a, b] = [touches[0], touches[1]];
  return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
};

type GestureTarget = Pick<Window, "addEventListener" | "removeEventListener">;

/**
 * Strg+wheel (Cmd on a Mac; a trackpad pinch arrives the same way) and a two-finger pinch zoom
 * the document. The engine only swallows Strg+wheel to keep the browser from zooming the page
 * (word/Drawing/HtmlPage.js and slide/Drawing/HtmlPage.js onMouseWhell) and only pinches in its
 * mobile touch manager (common/Scrolls/mobileTouchManagerBase.js), which the desktop mode does
 * not use. Listeners run in the capture phase on the frame's window, so the engine's own touch
 * and wheel handlers never see these events; a single finger and the plain wheel are left alone.
 * Nothing here focuses the engine, so no keyboard opens. Returns the function that removes them.
 */
export const attachZoomGestures = (
  win: GestureTarget,
  view: Pick<ViewCommands, "setZoom">,
  currentZoom: () => number | null,
): (() => void) => {
  let pinch: { percent: number; distance: number } | null = null;

  const onWheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    view.setZoom(wheelZoom(currentZoom() ?? 100, event.deltaY, event.deltaMode));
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
    view.setZoom(pinchZoom(pinch.percent, pinch.distance, distanceOf(event.touches)));
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) pinch = null;
  };

  const options = { capture: true, passive: false };
  win.addEventListener("wheel", onWheel, options);
  win.addEventListener("touchstart", onTouchStart, options);
  win.addEventListener("touchmove", onTouchMove, options);
  win.addEventListener("touchend", onTouchEnd, options);
  win.addEventListener("touchcancel", onTouchEnd, options);
  return () => {
    win.removeEventListener("wheel", onWheel, options);
    win.removeEventListener("touchstart", onTouchStart, options);
    win.removeEventListener("touchmove", onTouchMove, options);
    win.removeEventListener("touchend", onTouchEnd, options);
    win.removeEventListener("touchcancel", onTouchEnd, options);
  };
};
