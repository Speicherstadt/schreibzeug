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

const saved = { bytes: new Uint8Array() };
const save = vi.fn(async () => saved);
const editor = { save, markSaved: () => {} } as unknown as OpenedDocument<CoreState>;
const store = vi.fn(async () => {});
const answer = vi.fn();
const channel = { answerClosing: answer };
let shown: ReturnType<typeof useDocumentSave>;

const Probe = ({ state, readOnly, busy }: { state: CoreState; readOnly?: boolean; busy?: () => boolean }) => {
  shown = useDocumentSave(editor, state, store, { readOnly, busy, channel });
  return null;
};

describe("useDocumentSave, wenn der Server herunterfährt", () => {
  let root: Root;

  const show = (props: Parameters<typeof Probe>[0]) => act(async () => root.render(<Probe {...props} />));
  const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    for (const mock of [save, store, answer]) mock.mockClear();
    save.mockImplementation(async () => saved);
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

  it("speichert höchstens einmal je Sekunde, solange jemand weitertippt", async () => {
    // Umwandeln und Hochladen dauern länger als ein Schritt unten.
    save.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(saved), 150)));
    const typing = ahead({ closing: true });
    await show({ state: { ...typing, document: { ...typing.document, modified: true } } });
    // Kleine Schritte: React zeichnet erst am Ende eines act neu.
    for (let step = 0; step < 45; step++) await pass(100);
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(save.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("antwortet dem Server, solange etwas offen ist, und noch einmal, wenn alles gespeichert ist", async () => {
    await show({ state: ahead() });
    expect(answer).not.toHaveBeenCalled();
    await show({ state: ahead({ closing: true }) });
    expect(answer.mock.calls).toEqual([[true]]);
    await pass(1);
    await show({ state: ahead({ closing: true, saved: 3 }) });
    expect(answer.mock.calls.at(-1)).toEqual([false]);
  });

  it("nennt einen Fehlschlag nicht, den der Neustart erklärt, sonst schon", async () => {
    store.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await show({ state: ahead({ closing: true }) });
    await pass(1);
    expect(store).toHaveBeenCalledTimes(1);
    expect(shown.failure).toBeNull();

    store.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await show({ state: ahead() });
    await pass(3_000);
    expect(shown.failure).toContain("Failed to fetch");
  });

  it("speichert nicht, wer nur zusieht, und lässt den Server nicht warten", async () => {
    await show({ state: ahead({ closing: true }), readOnly: true });
    await pass(10_000);
    expect(save).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it("schneidet das Tippen in ein PDF-Feld nicht ab und speichert, sobald es verlassen ist", async () => {
    let typing = true;
    const busy = vi.fn(() => typing);
    await show({ state: ahead({ closing: true }), busy });
    await pass(2_000);
    expect(save).not.toHaveBeenCalled();
    expect(busy.mock.calls.length).toBeLessThan(20);
    typing = false;
    await pass(1_000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
