import { type CoreState, initialCoreState, type OpenedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Given = { session?: Partial<CoreState["session"]>; document?: Partial<CoreState["document"]> };

/** Eine offene Sitzung mit drei Änderungen, von denen eine Version nur eine hält. */
const ahead = ({ session, document }: Given = {}): CoreState => ({
  ...initialCoreState,
  status: "ready",
  document: { ...initialCoreState.document, ...document },
  session: { ...initialCoreState.session, seen: 3, saved: 1, lastAuthor: "me", ...session },
});

const shown = { state: ahead() };
const store = vi.fn(async () => {});
const exportDocument = vi.fn(async () => ({ bytes: new Uint8Array(), seen: 3 }));
const editor = {
  store: { get: () => shown.state },
  save: exportDocument,
  markSaved: () => {},
  markMaybeSaved: () => {},
} as unknown as OpenedDocument<CoreState>;

/** Die Verbindung zum Relay, soweit es hier zählt: Der Test sagt, was ankommt. */
const observers = new Set<(json: string) => void>();
const channel = {
  observe: (observer: (json: string) => void) => {
    observers.add(observer);
    return () => observers.delete(observer);
  },
};
const relay = (message: object) =>
  act(async () => {
    for (const observer of observers) observer(JSON.stringify(message));
  });
const announce = (saveAfter?: number) => relay({ type: "schreibzeug:closing", saveAfter });

let saving: ReturnType<typeof useDocumentSave>;
type ProbeProps = { state: CoreState; readOnly?: boolean; busy?: () => boolean };
const Probe = ({ state, readOnly = false, busy }: ProbeProps) => {
  saving = useDocumentSave(editor, state, store, { readOnly, busy, file: { collaboration: { channel } } });
  return null;
};

describe("useDocumentSave, wenn der Server herunterfährt", () => {
  let root: Root;
  const show = (state: CoreState, props: Omit<ProbeProps, "state"> = {}) => {
    shown.state = state;
    return act(async () => root.render(<Probe state={state} {...props} />));
  };
  // In Schritten, damit React dazwischen rendert.
  const pass = async (ms: number) => {
    for (let done = 0; done < ms; done += 100) await act(async () => vi.advanceTimersByTimeAsync(100));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    store.mockReset().mockResolvedValue(undefined);
    exportDocument.mockClear();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    expect(observers.size).toBe(0);
    vi.useRealTimers();
  });

  it("speichert sofort statt nach drei Sekunden und lässt eine offene Zelle offen", async () => {
    await show(ahead());
    await pass(1_000);
    expect(store).not.toHaveBeenCalled();
    await announce(0);
    await pass(100);
    expect(store).toHaveBeenCalledTimes(1);
    expect(exportDocument).toHaveBeenCalledWith({ auto: true });
  });

  it("speichert auch nach einem Fehlschlag sofort, statt auf den nächsten Versuch zu warten", async () => {
    store.mockRejectedValueOnce(new Error("weg"));
    await show(ahead());
    await pass(3_100);
    expect(saving.failure).not.toBeNull();
    await announce(0);
    await pass(100);
    expect(store).toHaveBeenCalledTimes(2);
  });

  it("wartet, bis es an der Reihe ist, und speichert dann nicht mehr, wenn ein anderer es getan hat", async () => {
    const other = { lastAuthor: "other" } as const;
    await show(ahead({ session: other }));
    await announce(2_000);
    await pass(1_900);
    expect(store).not.toHaveBeenCalled();
    await show(ahead({ session: { ...other, saved: 3 } }));
    await pass(5_000);
    expect(store).not.toHaveBeenCalled();
  });

  it("springt ein, wenn der Erste nicht speichert", async () => {
    await show(ahead({ session: { lastAuthor: "other" } }));
    await announce(2_000);
    await pass(2_100);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("macht nicht aus jedem Tastendruck eine Version, wenn jemand weitertippt", async () => {
    await show(ahead());
    await announce(0);
    for (let seen = 4; seen < 24; seen += 1) {
      await pass(200);
      await show(ahead({ session: { seen }, document: { modified: true } }));
    }
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("speichert nichts, wenn nichts offen ist oder jemand nur zusieht", async () => {
    await show(ahead({ session: { saved: 3 } }));
    await announce(0);
    await pass(10_000);
    await show(ahead(), { readOnly: true });
    await announce();
    await pass(10_000);
    expect(store).not.toHaveBeenCalled();
  });

  it("schneidet das Tippen in ein PDF-Feld nicht ab und speichert bald, nachdem es verlassen ist", async () => {
    const busy = vi.fn(() => true);
    await show(ahead(), { busy });
    await announce(0);
    await pass(2_000);
    expect(store).not.toHaveBeenCalled();
    expect(busy.mock.calls.length).toBeLessThan(5);
    busy.mockReturnValue(false);
    await pass(1_100);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("nennt den Neustart, bis die Verbindung wieder steht; der nächste Abriss ist wieder nur einer", async () => {
    await show(ahead());
    expect(saving.restarting).toBe(false);
    await announce(0);
    await show(ahead({ document: { connected: false } }));
    expect(saving.restarting).toBe(true);
    await show(ahead());
    expect(saving.restarting).toBe(false);
    await show(ahead({ document: { connected: false } }));
    expect(saving.restarting).toBe(false);
  });

  it("hält Text im Dokument, der wie die Ankündigung aussieht, nicht für eine", async () => {
    await show(ahead());
    await relay({ type: "saveChanges", changes: [{ change: '{"type":"schreibzeug:closing"}' }] });
    expect(saving.restarting).toBe(false);
  });
});
