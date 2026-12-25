import { describe, expect, it, vi } from "vitest";
import { type CoreEvent, type CoreState, initialCoreState } from "../src/core-state";
import { type EditorBinding, openDocument } from "../src/document";
import type { CommonEventArgs, EngineWindow } from "../src/engine-types";
import { createFakeEngine, type FakeApi } from "./fake-engine";

/** Ein Editor auf der nachgebauten Engine, dessen offene Eingabe `endInput` abschließt. */
const openWith = async (endInput: () => void, leavesInputWhenLost = false) => {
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
    leavesInputWhenLost,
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
    const { engine } = await openWith(endInput, leavesInputWhenLost);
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
