import { describe, expect, it } from "vitest";
import { clickWhereMade, keepDeferredClicks } from "../src/pdf-paint";

/** Ein PDF, auf dessen Zeichenfläche Klicks warten; `lock.open` ist die Sperre, auf die die Engine wartet. */
const pdf = () => {
  const done: string[] = [];
  const lock = { open: false };
  const waiting: Array<() => void> = [];
  const viewer = { onAfterPaintCallback: waiting, afterPaintCallbacks: () => {} };
  keepDeferredClicks({ Viewer: viewer, CollaborativeEditing: { Get_GlobalLock: () => lock.open } });
  return { done, lock, waiting, viewer };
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

  it("drops a click that still waits while a lock is open or the connection is gone, as the engine does", () => {
    const { done, lock, waiting, viewer } = pdf();
    lock.open = true;
    waiting.push(
      () => done.push("other"),
      () => waiting.push(() => done.push("click")),
    );
    viewer.afterPaintCallbacks();
    lock.open = false;
    viewer.afterPaintCallbacks();
    expect(done).toEqual(["other"]);
  });
});

describe("clickWhereMade", () => {
  it("lets the engine look for the field where the click was made, and puts the mouse back", () => {
    const mouse = { X: 10, Y: 20 };
    const hit: string[] = [];
    const doc = {
      OnMouseDown: (x: number, y: number) => void hit.push(`down ${x},${y} at ${mouse.X},${mouse.Y}`),
      OnMouseUp: (x: number, y: number) => void hit.push(`up ${x},${y} at ${mouse.X},${mouse.Y}`),
    };
    clickWhereMade(doc);
    Object.assign(mouse, { X: 300, Y: 400 });
    (doc as Parameters<typeof clickWhereMade>[0]).OnMouseDown(10, 20, mouse);
    (doc as Parameters<typeof clickWhereMade>[0]).OnMouseUp(10, 20, mouse);
    expect(hit).toEqual(["down 10,20 at 10,20", "up 10,20 at 10,20"]);
    expect(mouse).toEqual({ X: 300, Y: 400 });
  });
});
