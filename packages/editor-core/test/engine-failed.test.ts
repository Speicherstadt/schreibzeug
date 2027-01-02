import { describe, expect, it, vi } from "vitest";
import { type CoreEvent, type CoreState, initialCoreState } from "../src/core-state";
import { type EditorBinding, openDocument } from "../src/document";
import type { CommonEventArgs, EngineWindow } from "../src/engine-types";
import { createFakeEngine, type FakeApi } from "./fake-engine";

/** Beginnt, einen Editor auf der nachgebauten Engine zu öffnen, dessen offene Eingabe `endInput` abschließt. */
const startOpening = (
  endInput: () => void,
  extra: Partial<
    Pick<
      EditorBinding<EngineWindow, CommonEventArgs, FakeApi, CoreState, CoreEvent, object>,
      "inputArrived" | "leavesInputWhenLost" | "saveFile"
    >
  > = {},
) => {
  const engine = createFakeEngine();
  const binding: EditorBinding<
    EngineWindow,
    CommonEventArgs,
    FakeApi,
    CoreState,
    CoreEvent,
    Record<string, never>
  > = {
    format: "docx",
    createApi: () => new engine.window.Asc.asc_docs_api({}) as unknown as FakeApi,
    initialState: initialCoreState,
    reduce: (state) => state,
    events: () => ({}),
    setup: () => ({}),
    contentReady: () => {},
    resize: () => {},
    markUnchanged: () => {},
    endInput,
    ...extra,
  };
  const opening = openDocument(
    engine.window,
    {
      bytes: new Uint8Array([1]),
      title: "Kasse.xlsx",
      user: { id: "u1", name: "Anna" },
      convert: async () => ({ bytes: new Uint8Array([2]), media: {} }),
    },
    binding,
  );
  return { engine, opening };
};

const openWith = async (endInput: () => void, extra: Parameters<typeof startOpening>[1] = {}) => {
  const { engine, opening } = startOpening(endInput, extra);
  await vi.waitFor(() => engine.api().emit("asc_onDocumentContentReady"));
  return { engine, editor: await opening };
};

// sdkjs common/errorCodes.js: EditingError -25, von sendUnhandledError gemeldet; 3 ist ein anderer Fehler.
describe("a document whose engine fails while someone types", () => {
  it("takes over what is still being typed, once the engine says it failed", async () => {
    const endInput = vi.fn();
    const { engine } = await openWith(endInput);
    engine.api().emit("asc_onError", 3, 0);
    expect(endInput).not.toHaveBeenCalled();
    engine.api().emit("asc_onError", -25, 0);
    expect(endInput).toHaveBeenCalledTimes(1);
  });

  it("lets the engine go on into view mode when that fails too", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const { engine, editor } = await openWith(() => {
      throw new Error("Die Engine ist kaputt");
    });
    // sendUnhandledError trennt die Verbindung erst nach dem Ereignis: Eine Ausnahme hier hielte es auf.
    expect(() => engine.api().emit("asc_onError", -25, 0)).not.toThrow();
    expect(editor.store.get().document.failed).toBe(true);
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
  });
});

// sdkjs common/apiBase.js: `Disconnect` heißt getrennt, asc_onCoAuthoringDisconnect getrennt für immer.
describe("a document that loses its connection while someone types", () => {
  it.each([
    ["takes over what is being typed at once, if the engine leaves the field then", true, 1],
    ["leaves what is being typed open, if the engine does", false, 0],
  ])("%s", async (_name, leavesInputWhenLost, taken) => {
    const endInput = vi.fn();
    const { engine } = await openWith(endInput, { leavesInputWhenLost });
    const { Disconnect, LoadImage } = engine.window.Asc.c_oAscAsyncAction;
    engine.api().emit("asc_onStartAction", 0, LoadImage);
    expect(endInput).not.toHaveBeenCalled();
    engine.api().emit("asc_onStartAction", 0, Disconnect);
    expect(endInput).toHaveBeenCalledTimes(taken);
  });

  it("takes over what is being typed once the connection is gone for good", async () => {
    const endInput = vi.fn();
    const { engine } = await openWith(endInput);
    engine.api().emit("asc_onCoAuthoringDisconnect", true);
    expect(endInput).toHaveBeenCalledTimes(1);
  });
});

// Der Kopie einer ausgefallenen Engine fehlt, was die anderen seither schreiben (send-pending.ts).
describe("a document whose engine fails while a save waits for text to arrive", () => {
  it("is not saved", async () => {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const saveFile = vi.fn(async () => new Uint8Array([3]));
    const { engine, opening } = startOpening(() => {}, { inputArrived: () => arrived, saveFile });
    await vi.waitFor(() => engine.api().emit("asc_onDocumentContentReady"));
    const editor = await opening;
    const saving = editor.save();
    engine.api().emit("asc_onError", -25, 0);
    arrive();
    await expect(saving).rejects.toThrow("The engine failed.");
    expect(saveFile).not.toHaveBeenCalled();
  });
});

// sdkjs common/errorCodes.js: LoadingFontError -26; Externals.js lässt den Status dann auf 2 („lädt“).
describe("a font that does not load", () => {
  it("is given up once the engine has, so that it stops waiting for it", async () => {
    const { engine } = await openWith(() => {});
    const fonts = [
      { Id: "102", Status: 2, LoadingCounter: 3 },
      { Id: "103", Status: 2, LoadingCounter: 1 },
      { Id: "014", Status: 0, LoadingCounter: 0 },
      // Externals.js CFontFileLoaderEmbed: eine Schrift aus dem PDF, sie zählt keine Versuche.
      { Id: "Embedded: Helvetica", Status: 2 },
    ];
    Object.assign(engine.window.AscCommon.g_font_loader, { fontFiles: fonts });
    engine.api().emit("asc_onError", 3, 0);
    expect(fonts.map(({ Status }) => Status)).toEqual([2, 2, 0, 2]);
    engine.api().emit("asc_onError", -26, -1);
    expect(fonts.map(({ Status }) => Status)).toEqual([1, 2, 0, 2]);
  });
  it("is drawn with the regular style of Arial, so that its letters do not overlap", async () => {
    const { engine } = await openWith(() => {});
    const failed = { Id: "027", Status: 2, LoadingCounter: 3, stream_index: -1 };
    Object.assign(engine.window.AscCommon.g_font_loader, {
      fontFiles: [
        { Id: "079", Status: 0, stream_index: 4 },
        { Id: "082", Status: 0, stream_index: 7 },
        failed,
      ],
      fontInfos: [{ indexR: 2 }, { indexR: 1 }],
      map_font_index: { "DejaVu Serif": 0, "Liberation Sans": 1 },
    });
    engine.api().emit("asc_onError", -26, -1);
    expect(failed).toMatchObject({ Status: 1, stream_index: 7 });
  });

  it("is drawn with it as well where it is not the first font in its file", async () => {
    const { engine } = await openWith(() => {});
    const second = { indexR: 0, faceIndexR: 1 };
    const loaded = { indexR: 2, faceIndexR: 1 };
    Object.assign(engine.window.AscCommon.g_font_loader, {
      fontFiles: [
        { Id: "187", Status: 2, LoadingCounter: 3, stream_index: -1 },
        { Id: "082", Status: 0, stream_index: 7 },
        { Id: "004", Status: 0, stream_index: 8 },
      ],
      fontInfos: [second, { indexR: 1, faceIndexR: 0 }, loaded],
      map_font_index: { "WenQuanYi Zen Hei Mono": 0, "Liberation Sans": 1, "Asana Math": 2 },
    });
    engine.api().emit("asc_onError", -26, -1);
    expect(second.faceIndexR).toBe(0);
    expect(loaded.faceIndexR).toBe(1);
  });

  it("still blocks a document that has not opened, so that nobody types where nothing is saved", async () => {
    const { engine, opening } = startOpening(() => {});
    const fonts = [{ Id: "102", Status: 2, LoadingCounter: 3 }];
    Object.assign(engine.window.AscCommon.g_font_loader, { fontFiles: fonts });
    await vi.waitFor(() => engine.api().emit("asc_onError", -26, -1));
    await expect(opening).rejects.toThrow("error -26");
    // Die nächste Schrift scheitert, wenn das Öffnen schon als gescheitert gilt.
    engine.api().emit("asc_onError", -26, -1);
    expect(fonts.map(({ Status }) => Status)).toEqual([2]);
  });
});

describe("a PDF that needs a password", () => {
  it("does not open, as nobody asks for it here", async () => {
    const { engine, opening } = startOpening(() => {});
    await vi.waitFor(() => engine.api().emit("asc_onAdvancedOptions", 1));
    await expect(opening).rejects.toThrow("needs a password");
  });
});

const { Disconnect: DISCONNECT } = createFakeEngine().window.Asc.c_oAscAsyncAction;

// sdkjs pdf/src/document.js: Solange eine Sperranfrage offen ist, nimmt die Engine keine Eingabe an.
describe("a question to the relay that is still open when the engine takes no more input", () => {
  it.each<[string, (api: FakeApi) => void]>([
    ["the engine fails", (api) => api.emit("asc_onError", -25, 0)],
    ["the connection is gone for good", (api) => api.emit("asc_onCoAuthoringDisconnect", true)],
    ["the connection is lost", (api) => api.emit("asc_onStartAction", 0, DISCONNECT)],
  ])("is granted before the input is taken over: %s", async (_name, stop) => {
    const order: string[] = [];
    const { engine } = await openWith(() => order.push("Eingabe"), { leavesInputWhenLost: true });
    const relay = engine.api().CoAuthoringApi as unknown as { askLock(ids: unknown, answer: unknown): void };
    relay.askLock([{ guid: "feld" }], () => order.push("Antwort"));
    stop(engine.api());
    expect(order).toEqual(["Antwort", "Eingabe"]);
  });
});
