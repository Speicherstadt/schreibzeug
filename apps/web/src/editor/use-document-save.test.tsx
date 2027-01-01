import type { CoreState, OpenedDocument, SavedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageOf } from "../api/client";
import { replaceUnlessFailed, useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
let save: () => Promise<boolean>;

const stateWith = (failed: boolean) =>
  ({
    status: "ready",
    document: { modified: true, connected: true, failed },
    session: { seen: 0, saved: 0, lastAuthor: null },
  }) as unknown as CoreState;

/** Ein Editor, dessen Engine der Test ausfallen lässt: `fail` ändert nur den Store, wie die Engine. */
const editorOf = () => {
  let state = stateWith(false);
  const saved: SavedDocument = { bytes: new Uint8Array([1]), seen: 0 };
  const editor = {
    store: { get: () => state },
    save: vi.fn(async () => saved),
    markSaved: vi.fn(),
    markMaybeSaved: vi.fn(),
  } as unknown as OpenedDocument<CoreState>;
  return {
    editor,
    fail: () => {
      state = stateWith(true);
    },
  };
};

const Probe = ({
  editor,
  state,
  store,
}: {
  editor: OpenedDocument<CoreState>;
  state: CoreState;
  store: () => Promise<unknown>;
}) => {
  save = useDocumentSave(editor, state, store, { readOnly: state.document.failed }).save;
  return null;
};

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("useDocumentSave after the engine failed", () => {
  it("stores nothing, neither on its own nor when asked", async () => {
    const { editor, fail } = editorOf();
    const store = vi.fn(async () => {});
    await act(async () => root.render(<Probe editor={editor} state={stateWith(false)} store={store} />));
    fail();
    await act(async () => root.render(<Probe editor={editor} state={stateWith(true)} store={store} />));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(await act(() => save())).toBe(false);
    expect(store).not.toHaveBeenCalled();
  });

  it("stores nothing with a save that waited for one before it", async () => {
    const { editor, fail } = editorOf();
    const store = vi.fn(async () => fail());
    await act(async () => root.render(<Probe editor={editor} state={stateWith(false)} store={store} />));
    const results = await act(() => Promise.all([save(), save()]));
    expect(results).toEqual([true, false]);
    expect(store).toHaveBeenCalledTimes(1);
  });
});

describe("useDocumentSave with a cell open for typing", () => {
  it("leaves the cell alone when it saves on its own, and takes its text in when asked", async () => {
    const { editor } = editorOf();
    const store = vi.fn(async () => {});
    await act(async () => root.render(<Probe editor={editor} state={stateWith(false)} store={store} />));
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(editor.save).toHaveBeenLastCalledWith({ auto: true });
    await act(() => save());
    expect(editor.save).toHaveBeenLastCalledWith({ auto: false });
  });
});

describe("replaceUnlessFailed", () => {
  it("replaces the file until the engine fails, then refuses", async () => {
    const { editor, fail } = editorOf();
    const onReplace = vi.fn(async () => {});
    const replace = replaceUnlessFailed(editor, onReplace);
    await replace?.(new Uint8Array([1]), {});
    fail();
    const said = await replace?.(new Uint8Array([2]), {}).then(() => null, messageOf);
    expect(said).toBe("Im Editor ist ein Fehler aufgetreten. Lade die Datei neu, dann geht es wieder.");
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it("stays absent where the file cannot be replaced", () => {
    expect(replaceUnlessFailed(editorOf().editor, undefined)).toBeUndefined();
  });
});
