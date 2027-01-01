import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommonEventArgs, EngineApiBase, EngineWindow, PastedImage } from "../src/engine-types";
import type { ImageStore } from "../src/media";
import {
  type MissingImage,
  PASTE_TIMEOUT_MS,
  providePlaceholder,
  takePastedImages,
} from "../src/pasted-images";
import { trackPasting } from "../src/pasting";

const ORIGIN = "https://schreibzeug.example";
const OWN_IMAGE = `${ORIGIN}/api/files/f1/media/abc.png`;
const LOCK = [1, 7];
const PLACEHOLDER = "blob:platzhalter";
const LEFT_OUT = { url: PLACEHOLDER, path: "media/missing-picture.png" };
const FOREIGN = "https://fremd.example/bild.png";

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

type Clipboard = { html?: string; files?: File[] };

/** Ein Fenster der Engine, in dem sie gerade `dropped` oder den Inhalt der Zwischenablage einfügt. */
const setUp = (
  images: ImageStore | undefined,
  dropped: string | null = null,
  clipboard: Clipboard = {},
  spreadsheet = false,
  connection: (limitMs: number) => Promise<boolean> = async () => true,
) => {
  const urls: Record<string, string> = {};
  const locks: string[] = [];
  const fetched: string[] = [];
  const missing: MissingImage[][] = [];
  const errors: Array<(id: number) => void> = [];
  const pasting: boolean[] = [];
  const added: string[] = [];
  const undone: string[] = [];
  const frame = new EventTarget();
  const engine = { busy: false };
  document.body.innerHTML = dropped === null ? "" : `<div id="pmpastehtml">${dropped}</div>`;
  // happy-dom lädt keine Rahmen; der für die Zwischenablage ist hier nur sein Dokument.
  const pasteFrame = document.createElement("div");
  pasteFrame.id = "asc_pasteFrame";
  const contentDocument = new DOMParser().parseFromString(clipboard.html ?? "", "text/html");
  Object.assign(pasteFrame, { contentDocument });
  document.body.append(pasteFrame);
  const win = {
    closed: false,
    document,
    addEventListener: frame.addEventListener.bind(frame),
    location: { origin: ORIGIN },
    URL: { createObjectURL: () => PLACEHOLDER },
    Blob,
    // Der Browser kann ein Bild nicht lesen, von dem nur die ersten Bytes stimmen.
    createImageBitmap: async (blob: Blob) => {
      if ((await blob.text()).includes("kaputt")) throw new Error("The source image could not be decoded.");
      return { close: () => {} };
    },
    fetch: async (url: string): Promise<Response> => {
      fetched.push(url);
      return new Response("PNG aus dem anderen Dokument", { status: url.includes("gone") ? 404 : 200 });
    },
    Asc: { c_oAscAsyncActionType: { BlockInteraction: LOCK[0] }, c_oAscAsyncAction: { LoadImage: LOCK[1] } },
    AscCommon: {
      g_oDocumentUrls: { getUrls: () => urls, addUrls: (added: object) => Object.assign(urls, added) },
      g_specialPasteHelper: {
        specialPasteData: { images: clipboard.files ?? null },
        pasteStart: false,
        Paste_Process_End() {
          this.pasteStart = false;
        },
      },
    },
  };
  const api = {
    sync_StartAction: (...action: number[]) => locks.push(`start ${action}`),
    sync_EndAction: (...action: number[]) => locks.push(`end ${action}`),
    asc_registerCallback: (_: string, callback: (id: number) => void) => errors.push(callback),
    isLongAction: () => engine.busy,
    AddImageUrl: (urls: string[]) => added.push(...urls),
    Undo: () => void undone.push("Undo"),
    asc_Redo: () => void undone.push("asc_Redo"),
    ImageLoader: { map_image_index: {} as Record<string, { Status: number }> },
  };
  const running = {
    win: win as unknown as EngineWindow,
    api: api as unknown as EngineApiBase<CommonEventArgs>,
  };
  const tracked = trackPasting(
    running,
    (value) => pasting.push(value),
    () => true,
  );
  providePlaceholder(win as unknown as EngineWindow);
  takePastedImages({
    ...running,
    images,
    spreadsheet,
    onMissing: (images) => missing.push(images),
    connection,
    pasting: tracked,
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
  return {
    win,
    api,
    undone,
    contentDocument,
    paste,
    drop,
    urls,
    locks,
    fetched,
    missing,
    pasting,
    insertWhenFree: tracked.insertWhenFree,
    added,
    images: api.ImageLoader.map_image_index,
    engine,
    frame,
    reject: (id: number) => errors[0]?.(id),
  };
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
    const { paste, fetched, missing } = setUp(undefined);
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
    expect(missing).toEqual([[...others.map(() => ({ reason: "foreign" })), { reason: "readOnly" }]]);
  });

  it("takes a missing picture out of the pasted HTML and leaves the others in", async () => {
    const { paste } = setUp(createStore(), `<p>Text</p><img src="${FOREIGN}"><img src="${png}">`);
    const [left, kept] = await paste([FOREIGN, png]);
    expect(left).toEqual(LEFT_OUT);
    expect(kept?.path).toBe("media/1.png");
    expect([...document.querySelectorAll("img")].map((image) => image.src)).toEqual([png]);
    expect(document.body.textContent).toBe("Text");
  });

  it("takes one with a relative address out as well", async () => {
    // Text und Präsentation fragen nach dem Attribut, nicht nach der aufgelösten Adresse
    // (common/wordcopypaste.js `_Prepeare_recursive`).
    const { paste } = setUp(createStore(), '<p>Text</p><img src="bild.png">');
    await paste(["bild.png"]);
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("puts the stored place into a spreadsheet's HTML before the engine reads it again", async () => {
    const html = `<img src="${png}"><img src="${FOREIGN}"><img src="${png}">`;
    const { paste, contentDocument } = setUp(createStore(), null, { html }, true);
    const asked = [png, FOREIGN, png];
    const answers = await paste(asked);
    const sources = [...contentDocument.querySelectorAll("img")].map((image) => image.src);
    // Die Engine sucht die Antwort zu einem Bild über seine Adresse in `asked` (cell/model/clipboard.js).
    expect(sources).toEqual([asked[0], asked[2]]);
    expect(new Set(sources).size).toBe(2);
    expect(sources.every((source) => source.startsWith(`${ORIGIN}/api/files/f2/media/`))).toBe(true);
    expect(answers.map(({ path }) => path)).toEqual([
      "media/1.png",
      "media/missing-picture.png",
      "media/2.png",
    ]);
  });

  it("leaves the addresses alone in the other editors, which look the picture up by them", async () => {
    const { paste, contentDocument } = setUp(createStore(), null, { html: `<img src="${png}">` });
    const asked = [png];
    await paste(asked);
    expect(asked).toEqual([png]);
    expect(contentDocument.querySelector("img")?.src).toBe(png);
  });

  it("stores no picture the browser cannot read", async () => {
    const store = createStore();
    const { paste, drop, missing } = setUp(store);
    expect(await paste([`data:image/png;base64,${btoa("PNG kaputt")}`])).toEqual([LEFT_OUT]);
    expect(await drop([new File(["PNG kaputt"], "a.png")])).toEqual([-13, []]);
    expect(store.stored).toEqual([]);
    expect(missing).toEqual([[{ reason: "unsupported" }], [{ reason: "unsupported" }]]);
  });

  it("ends the lock when something goes wrong that nobody thought of", async () => {
    const { win, paste, locks, missing } = setUp(createStore());
    const error = new Error("unexpected");
    // Einmal beim Lesen der Zwischenablage; danach fragt pasting.ts dort nach dem Ende des Einfügens.
    const helper = vi.fn(() => ({ specialPasteData: { images: null } }));
    helper.mockImplementationOnce(() => {
      throw error;
    });
    Object.defineProperty(win.AscCommon, "g_specialPasteHelper", { get: helper });
    expect(await paste([png])).toEqual([LEFT_OUT]);
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing).toEqual([[{ reason: "failed", error }]]);
  });

  it("keeps the engine locked until it has the answer", async () => {
    const { win, locks } = setUp(createStore());
    const atAnswer = await new Promise((resolve) =>
      (win as unknown as EngineWindow).AscCommon.sendImgUrls?.({}, [png], () => resolve([...locks])),
    );
    expect(atAnswer).toEqual([`start ${LOCK}`]);
    expect(locks).toEqual([`start ${LOCK}`, `end ${LOCK}`]);
  });

  it("takes the file next to a foreign picture that was copied alone", async () => {
    const files = [new File(["PNG kopiert"], "image.png")];
    const store = createStore();
    const { paste, missing } = setUp(store, null, { html: `<img src="${FOREIGN}">`, files });
    expect((await paste([FOREIGN]))[0]?.path).toBe("media/1.png");
    expect(store.stored).toEqual(["PNG kopiert"]);
    expect(missing).toEqual([]);
  });

  it("leaves that file alone next to text, several pictures or dropped content", async () => {
    const files = [new File(["PNG kopiert"], "image.png")];
    const html = `<img src="${FOREIGN}">`;
    const beside = async (asked: string[], dropped: string | null, copied: string) => {
      const store = createStore();
      await setUp(store, dropped, { html: copied, files }).paste(asked);
      return store.stored;
    };
    expect(await beside([FOREIGN], null, `<p>Text</p>${html}`)).toEqual([]);
    expect(await beside([FOREIGN, `${FOREIGN}?2`], null, html)).toEqual([]);
    expect(await beside([FOREIGN], html, "")).toEqual([]);
  });

  it("puts a placeholder where a copied document's picture is gone", async () => {
    const { paste, missing } = setUp(createStore());
    expect(await paste([`${ORIGIN}/api/files/gone/media/abc.png`])).toEqual([LEFT_OUT]);
    expect(missing).toEqual([[{ reason: "unreadable" }]]);
  });

  it("ends the lock when nothing can be stored, and says why", async () => {
    const error = new Error("offline");
    const { paste, locks, missing } = setUp({ upload: () => Promise.reject(error) });
    expect(await paste([png])).toEqual([LEFT_OUT]);
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing).toEqual([[{ reason: "failed", error }]]);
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

describe("while pictures are on their way", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("tells it until the engine has put everything into the document", async () => {
    const { win, paste, pasting } = setUp(createStore());
    win.AscCommon.g_specialPasteHelper.pasteStart = true;
    const pasted = paste([png]);
    expect(pasting).toEqual([true]);
    await vi.advanceTimersByTimeAsync(1_000);
    await pasted;
    expect(pasting).toEqual([true]);
    win.AscCommon.g_specialPasteHelper.pasteStart = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(pasting).toEqual([true, false]);
  });

  it("stops telling it when the engine never says that it is done", async () => {
    const { win, drop, pasting } = setUp(createStore());
    win.AscCommon.g_specialPasteHelper.pasteStart = true;
    void drop([new File(["PNG"], "a.png")]);
    await vi.advanceTimersByTimeAsync(PASTE_TIMEOUT_MS + 1_000);
    expect(pasting).toEqual([true, false]);
  });

  it("puts in what was chosen meanwhile as soon as the engine takes it", async () => {
    const { engine, insertWhenFree, added, images, pasting } = setUp(createStore());
    engine.busy = true;
    images[OWN_IMAGE] = { Status: 0 };
    void insertWhenFree(OWN_IMAGE);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(added).toEqual([]);
    engine.busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(added).toEqual([OWN_IMAGE]);
    // Die Engine lädt es noch; vorher steht es nicht im Dokument.
    expect(pasting).toEqual([true]);
    images[OWN_IMAGE] = { Status: 1 };
    await vi.advanceTimersByTimeAsync(100);
    expect(pasting).toEqual([true, false]);
  });

  it.each(["dragover", "drop"])("takes nothing dropped (%s)", (type) => {
    const { frame, engine } = setUp(createStore());
    const reached = vi.fn();
    const send = () => {
      const event = new Event(type, { cancelable: true });
      const stop = vi.spyOn(event, "stopPropagation");
      frame.dispatchEvent(event);
      if (stop.mock.calls.length === 0) reached();
      return event.defaultPrevented;
    };
    expect(send()).toBe(false);
    engine.busy = true;
    expect(send()).toBe(true);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("takes nothing back meanwhile: the engine would put the content into a step already sent", async () => {
    const { win, api, paste, engine, undone } = setUp(createStore());
    win.AscCommon.g_specialPasteHelper.pasteStart = true;
    engine.busy = true;
    const pasted = paste([png]);
    api.Undo();
    api.asc_Redo();
    expect(undone).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    await pasted;
    engine.busy = false;
    api.Undo();
    api.asc_Redo();
    expect(undone).toEqual(["Undo", "asc_Redo"]);
  });

  it("leaves undo alone while the engine is busy with something else", () => {
    const { api, engine, undone } = setUp(createStore());
    engine.busy = true;
    api.Undo();
    expect(undone).toEqual(["Undo"]);
  });

  it("holds a spreadsheet's paste back until the connection is there again", async () => {
    const waiting: Array<(connected: boolean) => void> = [];
    const connection = () => new Promise<boolean>((resolve) => waiting.push(resolve));
    const { paste, locks, missing } = setUp(createStore(), null, {}, true, connection);
    const answered = vi.fn();
    void paste([png]).then(answered);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answered).not.toHaveBeenCalled();
    waiting[0]?.(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toHaveBeenCalled();
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    expect(missing).toEqual([]);
  });

  it("ends the lock and says that nothing was pasted when it stays away", async () => {
    const { win, paste, locks, missing, pasting } = setUp(createStore(), null, {}, true, async () => false);
    // Die Tabelle verwirft das Eingefügte, ohne das Einfügen zu beenden.
    win.AscCommon.g_specialPasteHelper.pasteStart = true;
    await paste([png]);
    expect(locks.at(-1)).toBe(`end ${LOCK}`);
    await vi.advanceTimersByTimeAsync(100);
    expect(pasting).toEqual([true, false]);
    expect(missing).toEqual([[{ reason: "disconnected" }]]);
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
