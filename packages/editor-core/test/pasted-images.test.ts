import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommonEventArgs, EngineApiBase, EngineWindow, PastedImage } from "../src/engine-types";
import type { ImageStore } from "../src/media";
import { type MissingImage, PASTE_TIMEOUT_MS, takePastedImages } from "../src/pasted-images";

const ORIGIN = "https://schreibzeug.example";
const OWN_IMAGE = `${ORIGIN}/api/files/f1/media/abc.png`;
const LOCK = [1, 7];

/** Ein Speicher, der wie der Server nur PNG nimmt und jedes Bild unter seiner Nummer ablegt. */
const createStore = () => {
  const stored: string[] = [];
  const upload: ImageStore["upload"] = async (bytes) => {
    const text = new TextDecoder().decode(bytes);
    if (!text.includes("PNG")) throw new Error("not an image");
    stored.push(text);
    return { name: `${stored.length}.png`, url: `${ORIGIN}/api/files/f2/media/${stored.length}.png` };
  };
  return { stored, upload };
};

const setUp = (images: ImageStore | undefined, html = "") => {
  const urls: Record<string, string> = {};
  const locks: string[] = [];
  const fetched: string[] = [];
  const missing: MissingImage[][] = [];
  const errors: Array<(id: number) => void> = [];
  document.body.innerHTML = `<div id="pmpastehtml">${html}</div>`;
  const win = {
    closed: false,
    document,
    location: { origin: ORIGIN },
    fetch: async (url: string) => {
      fetched.push(url);
      return new Response("PNG aus dem anderen Dokument", { status: url.includes("gone") ? 404 : 200 });
    },
    Asc: { c_oAscAsyncActionType: { BlockInteraction: LOCK[0] }, c_oAscAsyncAction: { LoadImage: LOCK[1] } },
    AscCommon: { g_oDocumentUrls: { addUrls: (added: object) => Object.assign(urls, added) } },
  };
  const api = {
    sync_StartAction: (...action: number[]) => locks.push(`start ${action}`),
    sync_EndAction: (...action: number[]) => locks.push(`end ${action}`),
    asc_registerCallback: (_: string, callback: (id: number) => void) => errors.push(callback),
  };
  takePastedImages({
    win: win as unknown as EngineWindow,
    api: api as unknown as EngineApiBase<CommonEventArgs>,
    images,
    onMissing: (images) => missing.push(images),
  });
  const { AscCommon } = win as unknown as EngineWindow;
  const paste = (asked: string[]) =>
    new Promise<PastedImage[]>((resolve) => AscCommon.sendImgUrls?.(api, asked, resolve));
  const drop = (files: File[]) =>
    new Promise<[number, string[]]>((resolve) =>
      AscCommon.UploadImageFiles?.(files, "f2", "anna", "", "", "", "", (error: number, found: string[]) =>
        resolve([error, found]),
      ),
    );
  return { win, paste, drop, urls, locks, fetched, missing, reject: (id: number) => errors[0]?.(id) };
};

const png = `data:image/png;base64,${btoa("PNG eingebettet")}`;

describe("takePastedImages", () => {
  it("stores embedded pictures and answers with their place, in the order asked", async () => {
    const store = createStore();
    const { paste, urls, locks, missing } = setUp(store);
    expect(await paste([png, OWN_IMAGE])).toEqual([
      { url: `${ORIGIN}/api/files/f2/media/1.png`, path: "media/1.png" },
      { url: `${ORIGIN}/api/files/f2/media/2.png`, path: "media/2.png" },
    ]);
    expect(store.stored).toEqual(["PNG eingebettet", "PNG aus dem anderen Dokument"]);
    expect(urls["media/2.png"]).toBe(`${ORIGIN}/api/files/f2/media/2.png`);
    expect(locks).toEqual([`start ${LOCK}`, `end ${LOCK}`]);
    expect(missing).toEqual([]);
  });

  it("asks no address but the pictures of this server's documents", async () => {
    const { paste, fetched, missing } = setUp(createStore());
    const others = [
      "https://fremd.example/api/files/f1/media/abc.png",
      `blob:https://fremd.example/0c1d`,
      `${ORIGIN}/api/auth/sign-out`,
      `${ORIGIN}/api/files/f1/content`,
      "http://169.254.169.254/latest/meta-data",
      "file:///C:/Temp/clip_image001.png",
      "bild.png",
      "",
    ];
    await paste([...others, `blob:${ORIGIN}/0c1d`]);
    expect(fetched).toEqual([`blob:${ORIGIN}/0c1d`]);
    expect(missing).toEqual([others.map(() => ({ reason: "foreign" }))]);
  });

  it("takes a missing picture out of the pasted HTML and leaves the others in", async () => {
    const foreign = "https://fremd.example/bild.png";
    const { paste } = setUp(createStore(), `<p>Text</p><img src="${foreign}"><img src="${png}">`);
    const [left, kept] = await paste([foreign, png]);
    expect(left).toEqual({ url: "error", path: "" });
    expect(kept?.path).toBe("media/1.png");
    expect([...document.querySelectorAll("img")].map((image) => image.src)).toEqual([png]);
    expect(document.body.textContent).toBe("Text");
  });

  it("puts a placeholder where a copied document's picture is gone", async () => {
    const store = createStore();
    const { paste, missing } = setUp(store);
    const [answer] = await paste([`${ORIGIN}/api/files/gone/media/abc.png`]);
    expect(answer?.path).toBe("media/1.png");
    expect(store.stored[0]).toMatch(/^.PNG/);
    expect(missing).toEqual([[{ reason: "unreadable" }]]);
  });

  it("ends the lock when nothing can be stored, and says why", async () => {
    const error = new Error("offline");
    const { paste, urls, locks, missing } = setUp({ upload: () => Promise.reject(error) });
    const [answer] = await paste([png]);
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing).toEqual([[{ reason: "failed", error }]]);
    // Ohne Speicher liegt der Platzhalter nur hier; die Datei hat ihn trotzdem.
    expect(answer?.url).toMatch(/^blob:/);
    expect(urls[answer?.path as string]).toBe(answer?.url);
  });

  it("refuses an SVG and an address that is no data, like the store does", async () => {
    const { paste, missing } = setUp(createStore());
    await paste(["data:image/svg+xml,%3Csvg%2F%3E", "data:image/png;base64,%%%"]);
    expect(missing[0]?.map(({ reason }) => reason)).toEqual(["failed", "unreadable"]);
  });

  it("answers nobody once the document is closed", async () => {
    const { win, paste, locks } = setUp(createStore());
    const answered = vi.fn();
    void paste([png]).then(answered);
    win.closed = true;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).not.toHaveBeenCalled();
    expect(locks).toEqual([`start ${LOCK}`]);
  });

  it("hands dropped files on as stored, and an error when none was", async () => {
    const { drop, missing } = setUp(createStore());
    const files = [new File(["PNG"], "a.png"), new File(["<svg/>"], "b.svg")];
    expect(await drop(files)).toEqual([0, [`${ORIGIN}/api/files/f2/media/1.png`]]);
    expect(missing).toHaveLength(1);
    expect(await drop([files[1] as File])).toEqual([-13, []]);
  });

  it("tells about dropped files the engine refuses itself (common/errorCodes.js)", () => {
    const { reject, missing } = setUp(createStore());
    reject(-9);
    reject(-10);
    reject(-63);
    expect(missing).toEqual([[{ reason: "tooLarge" }], [{ reason: "unsupported" }]]);
  });
});

describe("the time limit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("ends the lock when the stored picture never loads back, and leaves it out", async () => {
    const { win, paste, locks, missing } = setUp(createStore());
    win.fetch = () => new Promise(() => {});
    const pasted = paste([png]);
    await vi.advanceTimersByTimeAsync(PASTE_TIMEOUT_MS);
    expect((await pasted)[0]?.path).toBe("media/missing-picture.png");
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing[0]?.map(({ reason }) => reason)).toEqual(["failed"]);
  });

  it("ends the lock when the server never answers", async () => {
    const { paste, locks, missing } = setUp({ upload: () => new Promise(() => {}) });
    const pasted = paste([png, png]);
    await vi.advanceTimersByTimeAsync(PASTE_TIMEOUT_MS - 1);
    expect(locks).toEqual([`start ${LOCK}`]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pasted).toHaveLength(2);
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing[0]?.map(({ reason }) => reason)).toEqual(["failed", "failed"]);
  });
});
