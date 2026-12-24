import { describe, expect, it } from "vitest";
import { keepDeferredClicks } from "../src/pdf-paint";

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
