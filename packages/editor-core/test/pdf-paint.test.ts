import { describe, expect, it } from "vitest";
import { keepDeferredClicks } from "../src/pdf-paint";

/**
 * Eine Zeichenfläche bei 5, 5, auf der Klicks warten, die Maus und die Verbindung zum Relay. Die
 * Seite ist um `view.scroll` verschoben und um `view.zoom` vergrößert.
 */
const pdf = () => {
  const done: string[] = [];
  const mouse = { X: 10, Y: 20 };
  const state = { disconnected: false };
  const waiting: Array<() => void> = [];
  const view = { scroll: 0, zoom: 1 };
  const viewer = {
    x: 5,
    y: 5,
    endVisiblePage: 0,
    onAfterPaintCallback: waiting,
    afterPaintCallbacks: () => {},
    getPageByCoords: (x: number, y: number) => ({
      index: 0,
      x: (x - 5) / view.zoom,
      y: (y - 5 + view.scroll) / view.zoom,
    }),
  };
  const toWindow = (x: number, y: number) => ({ x: x * view.zoom, y: y * view.zoom - view.scroll });
  const doc = {
    Viewer: viewer,
    pagesTransform: [{ invert: { TransformPoint: toWindow } }],
    OnMouseDown: (x: number, y: number, _event: unknown) => void done.push(`down ${x},${y}`),
    OnMouseUp: (x: number, y: number, _event: unknown) => void done.push(`up ${x},${y}`),
  };
  keepDeferredClicks(doc, mouse, () => state.disconnected);
  return { doc, done, mouse, state, view, waiting, viewer };
};

describe("keepDeferredClicks", () => {
  it("keeps a click that has to wait for the next paint again, and runs each only once", () => {
    const { done, waiting, viewer } = pdf();
    waiting.push(
      () => done.push("other"),
      () => waiting.push(() => done.push("click")),
    );
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["other"]);
    viewer.afterPaintCallbacks();
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["other", "click"]);
  });

  it("lets a click hit the place it was made, however often it waits, and puts the mouse back", () => {
    const { done, mouse, waiting, viewer } = pdf();
    const click = () => done.push(`${mouse.X},${mouse.Y}`);
    waiting.push(() => waiting.push(click));
    Object.assign(mouse, { X: 300, Y: 400 });
    viewer.afterPaintCallbacks();
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["10,20"]);
    expect(mouse).toEqual({ X: 300, Y: 400 });
  });

  it("lets a click follow the page when it scrolls or zooms before its turn", () => {
    const { doc, done, mouse, view, waiting, viewer } = pdf();
    const { X, Y } = mouse;
    waiting.push(
      () => doc.OnMouseDown(X, Y, mouse),
      () => waiting.push(() => doc.OnMouseUp(X, Y, mouse)),
    );
    Object.assign(view, { scroll: 100 });
    viewer.afterPaintCallbacks();
    Object.assign(view, { scroll: 0, zoom: 2 });
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["down 10,-80", "up 15,35"]);
    expect(mouse).toEqual({ X: 10, Y: 20 });
  });

  it("leaves a click that does not wait where the engine has it, even if the mouse has moved on", () => {
    // Lädt die Schrift des Felds noch, ruft die Engine den Klick später mit seiner Stelle ab
    // (pdf/src/document.js OnMouseDown, checkFieldFont).
    const { doc, done, mouse, waiting, viewer } = pdf();
    waiting.push(() => done.push("other"));
    viewer.afterPaintCallbacks();
    Object.assign(mouse, { X: 300, Y: 400 });
    doc.OnMouseDown(10, 20, mouse);
    doc.OnMouseUp(10, 20, mouse);
    expect(done).toEqual(["other", "down 10,20", "up 10,20"]);
  });

  it("keeps the place in the window while a page just added has not been drawn", () => {
    const { done, mouse, view, waiting, viewer } = pdf();
    Object.assign(viewer, {
      endVisiblePage: 1,
      getPageByCoords: () => {
        throw new TypeError("no matrix for this page");
      },
    });
    waiting.push(() => done.push(`${mouse.X},${mouse.Y}`));
    Object.assign(view, { scroll: 100 });
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["10,20"]);
  });

  it("drops a click that still waits while there is no connection, as the engine does", () => {
    const { done, state, waiting, viewer } = pdf();
    state.disconnected = true;
    waiting.push(() => waiting.push(() => done.push("click")));
    viewer.afterPaintCallbacks();
    state.disconnected = false;
    viewer.afterPaintCallbacks();
    expect(done).toEqual([]);
  });
});
