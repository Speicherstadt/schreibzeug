import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endSilentFontRequests, FONT_SILENCE_MS } from "../src/silent-fonts";

/** Eine Anfrage, die nur sagt, was der Test ihr sagt; `fontFile` setzt die Engine (Externals.js). */
const setUp = (isOpen: () => boolean = () => true) => {
  const prototype = { send() {} };
  endSilentFontRequests({ XMLHttpRequest: { prototype } } as never, isOpen);
  const ask = (forFont = true) => {
    const target = new EventTarget();
    const tell = (name: string) => target.dispatchEvent(new Event(name));
    const failed = vi.fn();
    const abort = vi.fn(() => tell("loadend"));
    prototype.send.call(Object.assign(target, { onerror: failed, abort }, forFont ? { fontFile: {} } : {}));
    return { abort, failed, tell };
  };
  return { ask };
};

describe("a font request that gets no answer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("fails after a while, and its answer cannot come any more", () => {
    const { abort, failed } = setUp().ask();
    vi.advanceTimersByTime(FONT_SILENCE_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FONT_SILENCE_MS * 5);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("goes on for as long as data keeps coming, and fails once it stops", () => {
    const { failed, tell } = setUp().ask();
    for (const _ of Array.from({ length: 20 })) {
      vi.advanceTimersByTime(FONT_SILENCE_MS - 1);
      tell("progress");
    }
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FONT_SILENCE_MS);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("waits for its turn while another font still loads", () => {
    const { ask } = setUp();
    const loading = ask();
    const queued = ask();
    vi.advanceTimersByTime(FONT_SILENCE_MS - 1);
    loading.tell("progress");
    vi.advanceTimersByTime(FONT_SILENCE_MS - 1);
    loading.tell("loadend");
    vi.advanceTimersByTime(FONT_SILENCE_MS - 1);
    expect(queued.failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(queued.failed).toHaveBeenCalledTimes(1);
    expect(loading.failed).not.toHaveBeenCalled();
  });

  it("goes on while the document opens, which has a limit of its own", () => {
    const state = { open: false };
    const { failed } = setUp(() => state.open).ask();
    vi.advanceTimersByTime(FONT_SILENCE_MS * 3);
    expect(failed).not.toHaveBeenCalled();
    state.open = true;
    vi.advanceTimersByTime(FONT_SILENCE_MS);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("is told from other requests, which go on", () => {
    const { abort, failed } = setUp().ask(false);
    vi.advanceTimersByTime(FONT_SILENCE_MS * 3);
    expect(abort).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });
});
