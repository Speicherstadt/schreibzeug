import { type CoreState, initialCoreState, type OpenedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Eine offene Sitzung mit drei Änderungen, von denen eine Version nur eine hält. */
const ahead = (session: Partial<CoreState["session"]> = {}): CoreState => ({
  ...initialCoreState,
  status: "ready",
  session: { seen: 3, saved: 1, lastAuthor: "me", closing: false, ...session },
});

const save = vi.fn(async () => ({ bytes: new Uint8Array() }));
const editor = { save, markSaved: () => {} } as unknown as OpenedDocument<CoreState>;
const store = async () => {};

const Probe = ({ state, readOnly, busy }: { state: CoreState; readOnly?: boolean; busy?: () => boolean }) => {
  useDocumentSave(editor, state, store, readOnly, busy);
  return null;
};

describe("useDocumentSave, wenn der Server herunterfährt", () => {
  let root: Root;

  const show = (props: Parameters<typeof Probe>[0]) => act(async () => root.render(<Probe {...props} />));
  const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    save.mockClear();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("speichert sofort statt nach drei Sekunden", async () => {
    await show({ state: ahead() });
    await pass(1_000);
    expect(save).not.toHaveBeenCalled();
    await show({ state: ahead({ closing: true }) });
    await pass(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("speichert nicht, wer nur zusieht", async () => {
    await show({ state: ahead({ closing: true }), readOnly: true });
    await pass(10_000);
    expect(save).not.toHaveBeenCalled();
  });

  it("schneidet das Tippen in ein PDF-Feld nicht ab und speichert, sobald es verlassen ist", async () => {
    let typing = true;
    const busy = vi.fn(() => typing);
    await show({ state: ahead({ closing: true }), busy });
    await pass(2_000);
    expect(save).not.toHaveBeenCalled();
    expect(busy.mock.calls.length).toBeLessThan(20);
    typing = false;
    await pass(500);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
