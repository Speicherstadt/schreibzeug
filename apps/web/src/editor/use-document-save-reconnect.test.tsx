import { type CoreState, initialCoreState, type OpenedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { m } from "../paraglide/messages";
import { useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = vi.fn();
const exportDocument = vi.fn(async () => ({ bytes: new Uint8Array(), seen: 0 }));
const engine = { failed: false, modified: false, ended: false, typing: false };
const editor = {
  store: { get: () => ({ ...initialCoreState, document: { ...initialCoreState.document, ...engine } }) },
  save: () => exportDocument(),
  markSaved: () => {},
  markMaybeSaved: () => {},
} as unknown as OpenedDocument<CoreState>;
const busy = vi.fn(() => false);
let saving: ReturnType<typeof useDocumentSave>;

/** Was der Server ablehnt, wie es der API-Client wirft (api/client.ts). */
const refusal = (message: string) =>
  Object.assign(new Error(message), { status: 409, error: { kind: "conflict", message } });

const Probe = ({ connected, ...given }: { connected: boolean; modified?: boolean; ended?: boolean }) => {
  const document = { ...initialCoreState.document, connected, ...given };
  saving = useDocumentSave(editor, { ...initialCoreState, status: "ready", document }, store, { busy });
  return null;
};

describe("useDocumentSave nach einer Unterbrechung", () => {
  let root: Root;
  const show = (connected: boolean) => act(async () => root.render(<Probe connected={connected} />));

  beforeEach(() => {
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => act(async () => root.unmount()));

  it("vergisst einen Fehler von vorher, sobald die Verbindung wieder steht", async () => {
    store.mockRejectedValue(refusal("Die gemeinsame Sitzung ist vorbei."));
    await show(false);
    // Strg+S zwischen dem Neustart und dem Wiederverbinden: Der Server lehnt ab (collab/restart.ts `isOld`).
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: Die gemeinsame Sitzung ist vorbei.");
    await show(true);
    expect(saving.failure).toBeNull();
  });

  it("behält einen Fehler, solange die Verbindung steht", async () => {
    store.mockRejectedValue(refusal("voll"));
    await show(true);
    await act(async () => {
      await saving.save();
    });
    await show(true);
    expect(saving.failure).toBe("Nicht gespeichert: voll");
    // Tippen speichert noch nichts: Der Fehler gilt, bis es wieder klappt.
    await act(async () => root.render(<Probe connected modified />));
    expect(saving.failure).toBe("Nicht gespeichert: voll");
  });

  it("vergisst ihn auch, wenn der Editor aufgibt und nichts offen ist: Dann zählt nur noch neu laden", async () => {
    store.mockRejectedValue(new TypeError("Failed to fetch"));
    await show(false);
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar.");
    await act(async () => root.render(<Probe connected={false} ended />));
    expect(saving.failure).toBeNull();
  });

  it("vergisst den Fehler, wenn nichts mehr offen ist, weil jemand anderes gespeichert hat oder nach „Rückgängig“", async () => {
    store.mockRejectedValue(refusal("voll"));
    await act(async () => root.render(<Probe connected modified />));
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: voll");
    await act(async () => root.render(<Probe connected modified={false} />));
    expect(saving.failure).toBeNull();
  });

  it("vergisst einen Fehler, der erst kommt, wenn nichts mehr offen ist, statt ihn stehen zu lassen", async () => {
    const answer = Promise.withResolvers<void>();
    store.mockReturnValueOnce(answer.promise);
    engine.modified = true;
    await act(async () => root.render(<Probe connected modified />));
    let attempt: Promise<unknown> | undefined;
    await act(async () => {
      attempt = saving.save();
    });
    // Während des Versuchs: „Rückgängig“, oder jemand anderes hat gespeichert.
    engine.modified = false;
    await act(async () => root.render(<Probe connected modified={false} />));
    await act(async () => answer.reject(refusal("voll")));
    expect(await attempt).toBe(false);
    expect(saving.failure).toBeNull();
  });

  it("nennt ohne Netz den Grund in der Sprache der Oberfläche", async () => {
    store.mockRejectedValue(new TypeError("Failed to fetch"));
    await show(true);
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar.");
  });

  it("gibt einen Fehler der Engine nicht als fehlendes Netz aus", async () => {
    exportDocument.mockRejectedValueOnce(new TypeError("a is undefined"));
    await show(true);
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: Im Editor ist ein Fehler aufgetreten.");
  });

  it("vergisst den Fehler, wenn jemand selbst speichert: So wird derselbe Grund neu angesagt", async () => {
    store.mockRejectedValueOnce(refusal("voll"));
    await show(true);
    await act(async () => {
      await saving.save();
    });
    store.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => void saving.save());
    expect(saving.saving).toBe(true);
    expect(saving.failure).toBeNull();
  });

  it("behält den Fehler, während es von selbst wieder speichert, bis es gelingt", async () => {
    vi.useFakeTimers();
    try {
      store.mockReset().mockRejectedValueOnce(refusal("voll"));
      const stored = Promise.withResolvers<void>();
      store.mockReturnValueOnce(stored.promise);
      await act(async () => root.render(<Probe connected modified />));
      await act(async () => vi.advanceTimersByTimeAsync(3_000));
      expect(saving.failure).toBe("Nicht gespeichert: voll");
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(store).toHaveBeenCalledTimes(2);
      expect(saving.saving).toBe(true);
      expect(saving.failure).toBe("Nicht gespeichert: voll");
      await act(async () => stored.resolve());
      expect(saving.failure).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useDocumentSave, wenn die Engine endgültig getrennt ist", () => {
  let root: Root;
  // Nicht gesendeter Text hält `modified` auch nach dem Speichern wahr.
  const show = (ended: boolean, connected = true) =>
    act(async () => root.render(<Probe connected={connected} modified ended={ended} />));
  // In Schritten, damit React dazwischen rendert und eine Schleife auffiele.
  const wait = async () => {
    for (let s = 0; s < 60; s += 1) await act(async () => vi.advanceTimersByTimeAsync(1_000));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    store.mockReset();
    busy.mockReset().mockReturnValue(false);
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("speichert den Rest sofort und genau einmal, auch wenn der Socket schon zu ist", async () => {
    store.mockResolvedValue(undefined);
    await show(true, false);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(store).toHaveBeenCalledTimes(1);
    expect(saving.finished).toBe(true);
    await show(true);
    await wait();
    // Es ist gespeichert, also sagt es das auch, ohne noch einmal zu speichern (archive.ts fragt danach).
    expect(await act(() => saving.save())).toBe(true);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("speichert nichts, wenn die Engine ausgefallen ist: Ihrer Kopie fehlt, was andere schrieben", async () => {
    engine.failed = true;
    try {
      await show(true);
      await wait();
      expect(await act(() => saving.save())).toBe(false);
      expect(store).not.toHaveBeenCalled();
      expect(saving.finished).toBe(false);
    } finally {
      engine.failed = false;
    }
  });

  // Ohne Antwort, und mit einer vom Proxy, während der Server neu startet.
  it.each([
    [new TypeError("Failed to fetch"), "Der Server ist nicht erreichbar."],
    [refusal("HTTP 502"), "HTTP 502"],
  ])(
    "rät zu einer Kopie, wenn der Rest nicht ankommt: Neu geladen ist er weg (%s)",
    async (error, reason) => {
      engine.ended = true;
      try {
        store.mockRejectedValue(error);
        await show(true, false);
        await act(async () => vi.advanceTimersByTimeAsync(1));
        expect(saving.failure).toBe(
          `Nicht gespeichert. Lade eine Kopie herunter, dann die Seite neu. Grund: ${reason}`,
        );
      } finally {
        engine.ended = false;
      }
    },
  );

  it("rät nur einmal, was zu tun ist: Ist die Sitzung vorbei, kommt die Kopie vor dem Neuladen", async () => {
    engine.ended = true;
    try {
      store.mockRejectedValue(refusal(m.errors_session_gone()));
      await show(true, false);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(saving.failure).toBe(
        "Nicht gespeichert. Lade eine Kopie herunter, dann die Seite neu. Grund: Die gemeinsame Sitzung ist vorbei.",
      );
    } finally {
      engine.ended = false;
    }
  });

  it("meldet nichts als ungespeichert, wenn nach dem Aufgeben nichts offen ist und jemand Strg+S drückt", async () => {
    engine.ended = true;
    try {
      store.mockRejectedValue(new TypeError("Failed to fetch"));
      await act(async () => root.render(<Probe connected={false} ended />));
      await act(async () => {
        await saving.save();
      });
      expect(saving.failure).toBeNull();
    } finally {
      engine.ended = false;
    }
  });

  it("versucht es nach einer Ablehnung nicht wieder und nennt sie weiter", async () => {
    store.mockRejectedValue(refusal("Die gemeinsame Sitzung ist vorbei."));
    await show(true);
    await wait();
    await show(true, false);
    await show(true);
    await wait();
    expect(store).toHaveBeenCalledTimes(1);
    expect(saving.finished).toBe(false);
    expect(saving.failure).toContain("Die gemeinsame Sitzung ist vorbei.");
  });

  it("speichert nach einem Fehler noch einmal, wenn jemand es verlangt: Der Rest steht sonst nur hier", async () => {
    // Das Relay schickt die Engine auch weg, wenn die Platte voll ist (hub.ts `accepts`): Dann scheitert der eine Versuch.
    store.mockRejectedValueOnce(refusal("Der Speicher ist voll.")).mockResolvedValue(undefined);
    await show(true);
    await wait();
    expect(store).toHaveBeenCalledTimes(1);
    expect(await act(() => saving.save())).toBe(true);
    expect(store).toHaveBeenCalledTimes(2);
    expect(saving.finished).toBe(true);
    expect(saving.failure).toBeNull();
  });

  it("speichert nur einmal, wenn die Engine sich erst während des Bearbeitens endgültig trennt", async () => {
    store.mockResolvedValue(undefined);
    await show(false);
    await show(true);
    await wait();
    expect(store).toHaveBeenCalledTimes(1);
    expect(saving.finished).toBe(true);
  });

  it("fragt nicht pausenlos, ob das Textfeld verlassen ist", async () => {
    busy.mockReturnValue(true);
    await show(true);
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(busy.mock.calls.length).toBeLessThanOrEqual(4);
    busy.mockReturnValue(false);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(store).toHaveBeenCalledTimes(1);
  });
});

/** Das Relay hat die Engine weggeschickt, etwa weil das Protokoll voll ist: Was es nicht annahm, hält nur ihre Kopie. */
describe("useDocumentSave, wenn das Relay die Engine wegschickt", () => {
  const session = { baseVersion: 1, index: 46, key: "a", cuts: 0, member: "m" };
  const changedSince = Object.assign(new Error("changed"), {
    status: 409,
    error: { kind: "conflict", code: "changed_since", message: "changed" },
  });
  let root: Root;
  const sendAway = async () => {
    await act(async () => root.render(<Probe connected={false} modified ended />));
    await act(async () => vi.advanceTimersByTimeAsync(1));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    store.mockReset();
    exportDocument.mockResolvedValue({ bytes: new Uint8Array(), seen: 46, session } as never);
    Object.assign(engine, { ended: true, modified: true });
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    exportDocument.mockResolvedValue({ bytes: new Uint8Array(), seen: 0 });
    Object.assign(engine, { ended: false, modified: false, typing: false });
    vi.useRealTimers();
  });

  it("speichert die Kopie an Stelle des gemeinsamen Dokuments: Sonst verdrängten die anderen sie still", async () => {
    store.mockResolvedValue(undefined);
    await sendAway();
    expect(store.mock.calls).toEqual([[new Uint8Array(), { ...session, replaces: true }]]);
    expect(saving.failure).toBeNull();
    expect(saving.finished).toBe(true);
  });

  it("lässt die anderen weiterarbeiten, wenn das Relay alles hat", async () => {
    store.mockResolvedValue(undefined);
    engine.modified = false;
    await sendAway();
    expect(store.mock.calls).toEqual([[new Uint8Array(), session]]);
  });

  it("speichert sie sonst wie bisher und sagt, dass die anderen ohne sie weiterarbeiten", async () => {
    store.mockRejectedValueOnce(changedSince).mockResolvedValue(undefined);
    await sendAway();
    expect(store.mock.calls.map(([, given]) => given)).toEqual([{ ...session, replaces: true }, session]);
    expect(saving.failure).toBe(m.use_document_save_aside());
    expect(saving.finished).toBe(true);
  });

  it("sagt, dass nichts gespeichert ist, wenn der Server sie ganz ablehnt", async () => {
    store.mockRejectedValueOnce(changedSince).mockRejectedValue(refusal(m.errors_session_gone()));
    await sendAway();
    expect(saving.failure).toBe(m.use_document_save_ended({ reason: m.errors_session_gone() }));
    expect(saving.finished).toBe(false);
  });

  it("lässt ein Speichern, das vorher begann, eins wie immer sein: Seiner Kopie kann das Letzte fehlen", async () => {
    store.mockResolvedValue(undefined);
    engine.ended = false;
    await act(async () => root.render(<Probe connected modified />));
    const copied = Promise.withResolvers<never>();
    exportDocument.mockReturnValueOnce(copied.promise);
    const before = saving.save();
    await act(async () => vi.advanceTimersByTimeAsync(0));
    engine.ended = true;
    await sendAway();
    copied.resolve({ bytes: new Uint8Array(), seen: 40, session: { ...session, index: 40 } } as never);
    await act(async () => void (await before));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(store.mock.calls.map(([, given]) => given)).toEqual([
      { ...session, index: 40 },
      { ...session, replaces: true },
    ]);
    expect(saving.finished).toBe(true);
  });

  it("ersetzt auch, wenn nur die offene Zelle oder die Kopie etwas Ungesendetes hält", async () => {
    store.mockResolvedValue(undefined);
    Object.assign(engine, { modified: false, typing: true });
    await sendAway();
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    engine.typing = false;
    exportDocument.mockResolvedValue({
      bytes: new Uint8Array(),
      seen: 46,
      session,
      unsentAt: { seen: 46, cuts: 0 },
    } as never);
    await sendAway();
    expect(store.mock.calls.map(([, given]) => given)).toEqual([
      { ...session, replaces: true },
      { ...session, replaces: true },
    ]);
  });

  it("speichert gewöhnlich, solange die Engine verbunden ist, auch mit Ungesendetem: Sonst öffneten alle neu", async () => {
    store.mockResolvedValue(undefined);
    engine.ended = false;
    exportDocument.mockResolvedValue({
      bytes: new Uint8Array(),
      seen: 46,
      session,
      unsentAt: { seen: 46, cuts: 0 },
    } as never);
    await act(async () => root.render(<Probe connected modified />));
    await act(async () => void (await saving.save()));
    expect(store.mock.calls).toEqual([[new Uint8Array(), session]]);
  });

  it("versucht es nicht anders, wenn niemand sagt, was aus dem Speichern wurde", async () => {
    store.mockRejectedValue(new TypeError("Failed to fetch"));
    await sendAway();
    expect(store).toHaveBeenCalledTimes(1);
  });
});
