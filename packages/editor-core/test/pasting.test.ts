import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedChanges, initialCoreState, reduceCore } from "../src/core-state";
import type { CommonEventArgs, EngineApiBase, EngineWindow } from "../src/engine-types";
import { type MissingImage, takePastedImages } from "../src/pasted-images";
import { trackPasting } from "../src/pasting";
import { openWordDocument } from "../src/word";
import { createFakeEngine } from "./fake-engine";

/** Wie lange ein Einfügen gilt und was so lange wartet (pasting.ts, #379). */

const STORED = "https://schreibzeug.example/api/files/f1/media/1.png";
const OTHER = "https://schreibzeug.example/api/files/f1/media/2.png";

const setUp = (connection: (limitMs: number) => Promise<boolean> = async () => true, spreadsheet = false) => {
  const engine = { busy: false, connected: true };
  const images: Record<string, { Status: number }> = {};
  const added: string[] = [];
  const told: boolean[] = [];
  const missing: MissingImage[][] = [];
  const win = {
    closed: false,
    document,
    addEventListener: () => {},
    location: { origin: "https://schreibzeug.example" },
    Blob,
    createImageBitmap: async () => ({ close: () => {} }),
    fetch: async () => new Response("PNG"),
    Asc: { c_oAscAsyncActionType: { BlockInteraction: 1 }, c_oAscAsyncAction: { LoadImage: 7 } },
    AscCommon: {
      g_oDocumentUrls: { getUrls: () => ({}), addUrls: () => {} },
      g_specialPasteHelper: { specialPasteData: {}, pasteStart: false, Paste_Process_End: () => {} },
    } as Record<string, unknown>,
  };
  const api = {
    canSave: true,
    isLongAction: () => engine.busy,
    AddImageUrl: (urls: string[]) => added.push(...urls),
    ImageLoader: { map_image_index: images },
    sync_StartAction: () => {},
    sync_EndAction: () => {},
    asc_registerCallback: () => {},
  };
  const running = {
    win: win as unknown as EngineWindow,
    api: api as unknown as EngineApiBase<CommonEventArgs>,
  };
  const pasting = trackPasting(
    running,
    (value) => told.push(value),
    () => engine.connected,
  );
  takePastedImages({
    ...running,
    images: { upload: async () => ({ name: "1.png", url: STORED }) },
    spreadsheet,
    onMissing: (found) => missing.push(found),
    connection,
    pasting,
  });
  const drop = (callback: (error: number, urls: string[]) => void) =>
    (win.AscCommon.UploadImageFiles as (...rest: unknown[]) => void)([new File(["PNG"], "a.png")], callback);
  return { win, api, engine, images, added, told, missing, pasting, drop };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("while pictures are on their way", () => {
  it("counts as unsaved, so that closing the tab warns", () => {
    expect(hasUnsavedChanges(initialCoreState)).toBe(false);
    expect(hasUnsavedChanges(reduceCore(initialCoreState, { type: "pasting", value: true }))).toBe(true);
    // Text in einer offenen Zelle (cell-saving.ts) zählt genauso.
    expect(hasUnsavedChanges(reduceCore(initialCoreState, { type: "typing", value: true }))).toBe(true);
  });

  it("goes on until the last of several is in the document", async () => {
    const { told, pasting } = setUp();
    const first = pasting.begin();
    const second = pasting.begin();
    first();
    await vi.advanceTimersByTimeAsync(200);
    expect(told.at(-1)).toBe(true);
    second();
    await vi.advanceTimersByTimeAsync(200);
    expect(told.at(-1)).toBe(false);
  });

  it("goes on until the engine has loaded a dropped picture", async () => {
    const { drop, told, images } = setUp();
    images[STORED] = { Status: 0 };
    drop(() => {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(told).toEqual([true]);
    images[STORED] = { Status: 1 };
    await vi.advanceTimersByTimeAsync(100);
    expect(told).toEqual([true, false]);
  });

  it("holds a picture dropped on a spreadsheet back until the connection is there again", async () => {
    const waiting: Array<(connected: boolean) => void> = [];
    const { drop } = setUp(() => new Promise((resolve) => waiting.push(resolve)), true);
    const answered = vi.fn();
    drop(answered);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answered).not.toHaveBeenCalled();
    waiting[0]?.(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toHaveBeenCalledWith(0, [STORED]);
  });

  it("ends some seconds after the engine is free, also when it never says the paste is over", async () => {
    const { win, engine, told, pasting } = setUp();
    Object.assign(win.AscCommon.g_specialPasteHelper as object, { pasteStart: true });
    engine.busy = true;
    pasting.begin()();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(told).toEqual([true]);
    engine.busy = false;
    // So lange wartet die Engine auf die Antwort zu den Sperren (common/docscoapi.js `errorTimeOut`).
    await vi.advanceTimersByTimeAsync(10_000);
    expect(told).toEqual([true]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(told).toEqual([true, false]);
  });

  it("goes on while the engine asks for the locks, which only its global lock tells", async () => {
    const { win, told, pasting } = setUp();
    const asking = { now: true };
    Object.assign(win.AscCommon, { CollaborativeEditing: { Get_GlobalLock: () => asking.now } });
    pasting.begin()();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(told).toEqual([true]);
    asking.now = false;
    await vi.advanceTimersByTimeAsync(200);
    expect(told).toEqual([true, false]);
  });

  it("does not take the global lock for a question once the connection is gone", async () => {
    // Ohne Verbindung hält die Engine sie, bis sie wieder da ist (common/apiBase.js `sync_StartAction`).
    const { win, engine, told, pasting } = setUp();
    Object.assign(win.AscCommon, { CollaborativeEditing: { Get_GlobalLock: () => true } });
    engine.connected = false;
    pasting.begin()();
    await vi.advanceTimersByTimeAsync(200);
    expect(told).toEqual([true, false]);
  });

  it("gives the question about the locks its time only once a save is answered", async () => {
    const { win, api, told, pasting } = setUp();
    Object.assign(win.AscCommon.g_specialPasteHelper as object, { pasteStart: true });
    api.canSave = false;
    pasting.begin()();
    await vi.advanceTimersByTimeAsync(15_000);
    api.canSave = true;
    await vi.advanceTimersByTimeAsync(11_000);
    expect(told).toEqual([true]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(told).toEqual([true, false]);
  });

  it("reports an error of the engine in its own window and goes on", async () => {
    const { win, added, drop, told, pasting, engine } = setUp();
    const error = new Error("engine");
    const reported = vi.fn();
    Object.assign(win, { reportError: reported });
    drop(() => {
      throw error;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reported.mock.calls).toEqual([[error]]);
    expect(told).toEqual([true, false]);

    engine.busy = true;
    vi.spyOn(added, "push").mockImplementation(() => {
      throw error;
    });
    void pasting.insertWhenFree(OTHER);
    engine.busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reported).toHaveBeenCalledTimes(2);
    expect(told).toEqual([true, false, true, false]);
  });

  it("adds nothing chosen meanwhile once the document is closed, and stops waiting", async () => {
    const { win, engine, added, told, pasting } = setUp();
    engine.busy = true;
    void pasting.insertWhenFree(OTHER);
    win.closed = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(added).toEqual([]);
    expect(told).toEqual([true, false]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a document left while it is still being converted", () => {
  it("keeps no picture nobody would free", async () => {
    vi.useRealTimers();
    const engine = createFakeEngine();
    const kept = vi.mocked(URL.createObjectURL);
    kept.mockClear();
    type Converted = { bytes: Uint8Array; media: Record<string, Uint8Array> };
    const waiting: Array<(converted: Converted) => void> = [];
    void openWordDocument(engine.window, {
      bytes: new Uint8Array([1]),
      title: "Brief.docx",
      user: { id: "u1", name: "Anna" },
      convert: () => new Promise<Converted>((resolve) => waiting.push(resolve)),
    });
    engine.window.dispatchEvent(new Event("pagehide"));
    Object.assign(engine.window, { closed: true });
    waiting[0]?.({ bytes: new Uint8Array([2]), media: { "image1.png": new Uint8Array([3]) } });
    await new Promise((done) => setTimeout(done, 20));
    expect(kept).not.toHaveBeenCalled();
  });
});
