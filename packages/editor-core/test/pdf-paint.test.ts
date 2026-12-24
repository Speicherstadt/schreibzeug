import { describe, expect, it } from "vitest";
import { keepDeferredClicks } from "../src/pdf-paint";

describe("keepDeferredClicks", () => {
  it("keeps a click that has to wait for the next paint again, and runs each only once", () => {
    const done: string[] = [];
    const waiting: Array<() => void> = [];
    const viewer = { onAfterPaintCallback: waiting, afterPaintCallbacks: () => {} };
    keepDeferredClicks(viewer);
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
});
