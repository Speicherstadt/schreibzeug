import { describe, expect, it } from "vitest";
import { keepDeferredClicks } from "../src/pdf-paint";

/** Eine Zeichenfläche, auf der Klicks warten, die Maus und die Verbindung zum Relay. */
const pdf = () => {
  const done: string[] = [];
  const mouse = { X: 10, Y: 20 };
  const state = { disconnected: false };
  const waiting: Array<() => void> = [];
  const viewer = { onAfterPaintCallback: waiting, afterPaintCallbacks: () => {} };
  keepDeferredClicks(viewer, mouse, () => state.disconnected);
  return { done, mouse, state, waiting, viewer };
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
