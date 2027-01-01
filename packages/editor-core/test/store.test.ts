import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, waitFor } from "../src/store";

describe("waitFor", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("does not wait for what holds already", async () => {
    expect(await waitFor(createStore(1), (value) => value === 1, 1_000)).toBe(true);
  });

  it("goes on with the change that makes it hold", async () => {
    const store = createStore(0);
    const waited = waitFor(store, (value) => value === 2);
    const done = vi.fn();
    void waited.then(done);
    store.set(() => 1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).not.toHaveBeenCalled();
    store.set(() => 2);
    expect(await waited).toBe(true);
  });

  it("gives up after the limit", async () => {
    const waited = waitFor(createStore(0), (value) => value === 1, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await waited).toBe(false);
  });
});
