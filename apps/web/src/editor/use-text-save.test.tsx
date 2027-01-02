import { sha256Hex, type TextEditor } from "@schreibzeug/text-editor";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TextSave, useTextSave } from "./use-text-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FORM = { encoding: "utf-8", bom: false, lineEnding: "\n" } as unknown as Parameters<
  typeof useTextSave
>[0]["form"];
const changedSince = () =>
  Object.assign(new Error("409"), {
    status: 409,
    error: { kind: "conflict", code: "changed_since", message: "changed" },
  });

/** Der Text im Editor und der gespeicherte: Weichen sie ab, ist etwas offen (text-editor `modified`). */
const texts = { now: "", stored: "" };
const opened: { sha256: string; lost?: string[] | undefined } = { sha256: "0" };
const editor = {
  state: () => ({ modified: texts.now !== texts.stored }),
  text: () => texts.now,
  markSaved: (text: string) => {
    texts.stored = text;
  },
} as unknown as TextEditor;
const store = vi.fn<(bytes: Uint8Array, over: string) => Promise<unknown>>();
let saving: TextSave;

const Probe = ({ revision }: { revision: number }) => {
  saving = useTextSave({
    editor,
    form: FORM,
    openedSha256: opened.sha256,
    lostSha256: opened.lost,
    modified: { value: texts.now !== texts.stored, revision },
    readOnly: false,
    store,
  });
  return null;
};

/** Prüfsummen, die noch rechnen: Das geschieht neben der Seite, und die vorgestellte Uhr wartet nicht darauf. */
const hashing = new Set<Promise<unknown>>();
const digest = crypto.subtle.digest.bind(crypto.subtle);
vi.spyOn(crypto.subtle, "digest").mockImplementation((...args) => {
  const hash = digest(...args);
  hashing.add(hash);
  return hash.finally(() => hashing.delete(hash));
});
const hashed = async (): Promise<void> => {
  if (hashing.size === 0) return;
  await Promise.all(hashing);
  await vi.advanceTimersByTimeAsync(0);
  return hashed();
};

/** Schritt für Schritt: Wie im Browser ist eine Prüfsumme fertig, lange bevor die nächste Sekunde um ist. */
const wait = async (ms: number): Promise<void> => {
  const step = Math.min(ms, 1_000);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(step);
    await hashed();
  });
  if (ms > step) await wait(ms - step);
};

describe("useTextSave: der Speicherfehler", () => {
  let root: Root;
  let revision = 0;
  const type = (text: string) => {
    texts.now = text;
    revision += 1;
    return act(async () => root.render(<Probe revision={revision} />));
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    Object.assign(texts, { now: "", stored: "" });
    store.mockReset();
    root = createRoot(document.createElement("div"));
    await type("");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("sagt nach einem Konflikt weiter, dass nichts gespeichert wird, auch nach „Rückgängig“ und Weitertippen", async () => {
    store.mockRejectedValue(changedSince());
    await type("a");
    await wait(2_000);
    expect(saving.failure).toBe("Nicht gespeichert: Die Datei wurde inzwischen geändert.");
    await type("");
    await type("ab");
    await wait(60_000);
    // Von selbst speichert der Editor nach dem Konflikt nicht mehr.
    expect(store).toHaveBeenCalledTimes(1);
    expect(saving.failure).toBe("Nicht gespeichert: Die Datei wurde inzwischen geändert.");
  });

  it("sagt es auch, wenn nach „Rückgängig“ jemand selbst speichert und dann weitertippt", async () => {
    store.mockRejectedValue(changedSince());
    await type("a");
    await wait(2_000);
    await type("");
    expect(saving.failure).toBeNull();
    await act(async () => void (await saving.save()));
    await type("ab");
    expect(saving.failure).toBe("Nicht gespeichert: Die Datei wurde inzwischen geändert.");
  });

  it("vergisst einen Fehler, der erst kommt, wenn nach „Rückgängig“ nichts mehr offen ist", async () => {
    const answer = Promise.withResolvers<void>();
    store.mockReturnValueOnce(answer.promise);
    await type("a");
    await wait(2_000);
    expect(store).toHaveBeenCalledTimes(1);
    await type("");
    await act(async () => answer.reject(new TypeError("Failed to fetch")));
    await wait(60_000);
    expect(saving.failure).toBeNull();
  });

  it("behält den Fehler, während es von selbst wieder speichert, und vergisst ihn, wenn es gelingt", async () => {
    const stored = Promise.withResolvers<void>();
    store.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockReturnValueOnce(stored.promise);
    await type("a");
    await wait(2_000);
    await wait(15_000);
    expect(store).toHaveBeenCalledTimes(2);
    expect(saving.saving).toBe(true);
    expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar.");
    // Der Versuch gelingt, auch wenn inzwischen schon wieder etwas offen ist.
    await type("ab");
    await act(async () => stored.resolve());
    await wait(0);
    expect(saving.failure).toBeNull();
  });

  it("vergisst den Fehler, wenn jemand selbst speichert: So wird derselbe Grund neu angesagt", async () => {
    store
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockReturnValueOnce(new Promise<void>(() => {}));
    await type("a");
    await wait(2_000);
    expect(saving.failure).not.toBeNull();
    await act(async () => void saving.save());
    expect(saving.saving).toBe(true);
    expect(saving.failure).toBeNull();
  });
});

describe("useTextSave: während ein Speichern läuft", () => {
  let root: Root;
  let revision = 0;
  const answers: Array<() => void> = [];
  const type = (text: string) => {
    texts.now = text;
    revision += 1;
    return act(async () => root.render(<Probe revision={revision} />));
  };
  const saveByHand = () => act(async () => void saving.save());
  /** Der Server nimmt das `number`-te Speichern an. */
  const accept = async (number: number) => {
    await act(async () => answers[number - 1]?.());
    await wait(0);
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    Object.assign(texts, { now: "", stored: "" });
    answers.length = 0;
    store.mockReset().mockImplementation(() => {
      const answer = Promise.withResolvers<void>();
      answers.push(answer.resolve);
      return answer.promise;
    });
    root = createRoot(document.createElement("div"));
    await type("");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("geht nie mehr als eins zugleich hinaus: Das zweite träfe auf eine Version, die es nicht kennt", async () => {
    await type("a");
    await saveByHand();
    await type("ab");
    await saveByHand();
    expect(store).toHaveBeenCalledTimes(1);
    await accept(1);
    expect(store).toHaveBeenCalledTimes(2);
    // Das erste ist fertig, das zweite läuft noch: Auch das dritte wartet.
    expect(saving.saving).toBe(true);
    await type("abc");
    await saveByHand();
    expect(store).toHaveBeenCalledTimes(2);
    await accept(2);
    expect(store).toHaveBeenCalledTimes(3);
    await accept(3);
    expect(saving.saving).toBe(false);
    expect(texts.stored).toBe("abc");
  });

  it("bestellt der Editor von selbst keins: Er wartet danach wieder zwei Sekunden", async () => {
    await type("a");
    await wait(2_000);
    expect(store).toHaveBeenCalledTimes(1);
    await type("ab");
    await wait(5_000);
    await accept(1);
    await wait(1_000);
    expect(store).toHaveBeenCalledTimes(1);
    await wait(1_000);
    expect(store).toHaveBeenCalledTimes(2);
    await accept(2);
    expect(texts.stored).toBe("ab");
  });
});

describe("useTextSave: von selbst", () => {
  let root: Root;
  const type = (text: string) => {
    texts.now = text;
    return act(async () => root.render(<Probe revision={text.length} />));
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    Object.assign(texts, { now: "", stored: "" });
    store.mockReset().mockResolvedValue(undefined);
    root = createRoot(document.createElement("div"));
    await type("");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("speichert es nicht mitten im Tippen, sondern zwei Sekunden nach der letzten Änderung", async () => {
    await type("a");
    await wait(1_500);
    await type("ab");
    await wait(1_500);
    expect(store).not.toHaveBeenCalled();
    await wait(500);
    expect(store).toHaveBeenCalledTimes(1);
    expect(texts.stored).toBe("ab");
  });
});

/** Ein Server, der wie `saveContent` nur über die neueste Version speichert, und dessen Antwort ausbleiben kann. */
const serverWith = async (first: string) => {
  const file = { text: first, sha256: await sha256Hex(new TextEncoder().encode(first)) };
  const next = { arrives: true, answers: true };
  const save = async (bytes: Uint8Array, over: string) => {
    const { arrives, answers } = next;
    Object.assign(next, { arrives: true, answers: true });
    if (arrives) {
      if (over !== file.sha256) throw changedSince();
      Object.assign(file, { text: new TextDecoder().decode(bytes), sha256: await sha256Hex(bytes) });
    }
    if (!answers) throw new TypeError("Failed to fetch");
  };
  return { file, next, save };
};

describe("useTextSave: nach einer verlorenen Antwort", () => {
  let root: Root;
  let revision = 0;
  const type = (text: string) => {
    texts.now = text;
    revision += 1;
    return act(async () => root.render(<Probe revision={revision} />));
  };
  /** Tippt „Weg“ über „Da“; die Antwort auf das Speichern geht verloren. */
  const loseAnswer = async (arrives: boolean) => {
    const server = await serverWith("Da");
    opened.sha256 = server.file.sha256;
    store.mockImplementation(server.save);
    await type("Da");
    Object.assign(server.next, { arrives, answers: false });
    await type("Weg");
    await wait(2_000);
    await vi.waitFor(() => expect(saving.failure).not.toBeNull());
    return server;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(texts, { now: "Da", stored: "Da" });
    store.mockReset();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("gilt nach „Rückgängig“ erst als gespeichert, wenn die Datei das Zurückgenommene nicht mehr enthält", async () => {
    const { file } = await loseAnswer(true);
    expect(file.text).toBe("Weg");
    await type("Da");
    expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar.");
    await wait(15_000);
    expect(file.text).toBe("Da");
    expect(saving.failure).toBeNull();
    expect(saving.asking).toBe(false);
  });

  it("speichert weiter über die eigene Kopie, ohne nach einem Konflikt zu fragen", async () => {
    const { file } = await loseAnswer(true);
    await type("Weg und mehr");
    await wait(15_000);
    expect(file.text).toBe("Weg und mehr");
    expect(saving.conflict).toBe(false);
    expect(saving.failure).toBeNull();
  });

  it("weiß auch nach einer neuen Anmeldung noch, dass die Kopie in der Datei die eigene sein kann", async () => {
    const { file } = await loseAnswer(true);
    const [sha256 = "", ...lost] = saving.bases();
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    Object.assign(opened, { sha256, lost });
    // Der Editor vergleicht jetzt mit dem, was in der Datei steht (use-text-file.ts).
    texts.stored = file.text;
    await type("Da");
    expect(saving.unsure).toBe(true);
    await wait(2_000);
    await vi.waitFor(() => expect(file.text).toBe("Da"));
    expect(saving.conflict).toBe(false);
    opened.lost = undefined;
  });

  it("speichert auch, wenn schon die Anfrage nicht ankam", async () => {
    const { file } = await loseAnswer(false);
    await type("Weg und mehr");
    await wait(15_000);
    expect(file.text).toBe("Weg und mehr");
    expect(saving.conflict).toBe(false);
  });

  it("fragt weiter nach, wenn wirklich jemand anderes gespeichert hat", async () => {
    const { file } = await loseAnswer(true);
    Object.assign(file, { text: "Fremd", sha256: "fremd" });
    await type("Weg und mehr");
    await wait(15_000);
    expect(file.text).toBe("Fremd");
    expect(saving.asking).toBe(true);
    expect(saving.failure).toBe("Nicht gespeichert: Die Datei wurde inzwischen geändert.");
  });

  it("wartet nach einem Konflikt nicht auf eine Kopie, die der Server nicht annehmen kann", async () => {
    const { file, next } = await loseAnswer(false);
    Object.assign(file, { text: "Fremd", sha256: "fremd" });
    await wait(15_000);
    expect(saving.conflict).toBe(true);
    act(() => saving.dismiss());
    Object.assign(next, { arrives: false, answers: false });
    await act(async () => saving.save());
    await vi.waitFor(() =>
      expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar."),
    );
    await type("Da");
    expect(saving.unsure).toBe(false);
  });

  it("wartet auch dann nicht darauf, wenn das nächste Speichern schon vor dem Konflikt bestellt war", async () => {
    const { file, next } = await loseAnswer(false);
    Object.assign(file, { text: "Fremd", sha256: "fremd" });
    const answer = Promise.withResolvers<void>();
    store.mockReturnValueOnce(answer.promise);
    await act(async () => void saving.save());
    await act(async () => void saving.save());
    store.mockImplementationOnce(async () => {
      Object.assign(next, { arrives: false, answers: false });
      throw changedSince();
    });
    await act(async () => answer.reject(changedSince()));
    await vi.waitFor(() => expect(saving.saving).toBe(false));
    expect(saving.conflict).toBe(true);
    expect(saving.failure).toBe("Nicht gespeichert: Der Server ist nicht erreichbar.");
    await type("Da");
    expect(saving.unsure).toBe(false);
    expect(saving.failure).toBeNull();
  });

  it("vergisst den Fehler nach „Rückgängig“ gleich, wenn der Server das Speichern abgelehnt hat", async () => {
    const full = { status: 507, error: { kind: "internal", code: "storage_full", message: "voll" } };
    store.mockRejectedValue(Object.assign(new Error("507"), full));
    await type("Weg");
    await wait(2_000);
    expect(saving.failure).not.toBeNull();
    await type("Da");
    expect(saving.failure).toBeNull();
    expect(saving.unsure).toBe(false);
  });

  it("vergisst den Fehler nach „Rückgängig“ gleich, wenn ohne Netz nichts hinausging", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await loseAnswer(false);
    await type("Da");
    expect(saving.failure).toBeNull();
    onLine.mockRestore();
  });
});
