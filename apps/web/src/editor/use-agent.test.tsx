import { type CoreState, initialCoreState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Files, FilesProvider } from "../api/context";
import { type AgentDeps, useAgent } from "./use-agent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const files = { agentUrl: () => "ws://test/agent", info: { mode: "server" } } as unknown as Files;

/** Der WebSocket zum Server: Der Test gibt Aufträge hinein und liest die Antworten. */
class TestSocket {
  static readonly OPEN = 1;
  static current: TestSocket;
  readyState = TestSocket.OPEN;
  onmessage: ((event: { data: string }) => Promise<void>) | null = null;
  onclose: (() => void) | null = null;
  replies: unknown[] = [];
  constructor() {
    TestSocket.current = this;
  }
  send(text: string) {
    this.replies.push(JSON.parse(text));
  }
  close() {}
}

let host: HTMLElement;
let root: Root;

const stateWith = (modified: boolean, connected = true): CoreState => ({
  ...initialCoreState,
  status: "ready",
  document: { ...initialCoreState.document, modified, connected },
});

type OpenDocument = {
  matches: number;
  modified: boolean;
  connected?: boolean;
  save?: () => Promise<boolean>;
  /** Hört, welchen neuen Text die Engine einsetzen soll. */
  onReplace?: (replacement: string) => void;
  runBuilder?: () => Promise<unknown>;
};

/** Ein offenes Dokument mit so vielen Treffern; ohne `save` scheitert das Speichern. */
const Open = ({
  matches,
  modified,
  connected,
  save = async () => false,
  onReplace,
  runBuilder = async () => [{ type: "paragraph", text: "Hallo" }],
}: OpenDocument) => {
  const state = stateWith(modified, connected);
  const editor = {
    store: { get: () => state },
    runBuilder,
    search: {
      find: () => matches,
      replace: () => false,
      replaceCounted: async (_query: unknown, replacement: string) => {
        onReplace?.(replacement);
        return matches;
      },
      notReplaceable: () => null,
      end: () => {},
    },
  } as unknown as AgentDeps["editor"];
  const { bar, dialog } = useAgent({
    fileId: "datei",
    editor,
    kind: "word",
    state,
    readOnly: false,
    save,
    name: "hello.docx",
  });
  return (
    <>
      {bar}
      {dialog}
    </>
  );
};

const open = (document: OpenDocument) =>
  act(async () =>
    root.render(
      <FilesProvider files={files}>
        <Open {...document} />
      </FilesProvider>,
    ),
  );

const receive = (request: object) => void TestSocket.current.onmessage?.({ data: JSON.stringify(request) });
const sendCommand = (id: string, command: object) => act(async () => receive({ type: "job", id, command }));

/** Der Assistent will „Alt“ durch diesen Text ersetzen. */
const replaceWith = (replace: string) => ({ type: "replaceText", search: "Alt", replace, matchCase: true });
const send = (id: string, replace: string) => sendCommand(id, replaceWith(replace));

const buttonFor = (label: string) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === label);
const click = (label: string) => act(async () => buttonFor(label)?.click());

/** Was der Assistent auf „Suchen und Ersetzen“ hört, nachdem die Person es erlaubt hat. */
const replyTo = async (document: OpenDocument) => {
  await open(document);
  await send("1", "Neu");
  await click("Erlauben");
  return TestSocket.current.replies[0];
};

beforeEach(() => {
  vi.stubGlobal("WebSocket", TestSocket);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a job whose save fails", () => {
  it("is no failure when it changed nothing and nothing was open", async () => {
    expect(await replyTo({ matches: 0, modified: false })).toEqual({
      type: "result",
      id: "1",
      ok: true,
      text: "„Alt“ kommt im Dokument nicht vor; nichts ersetzt.",
    });
  });

  it("fails when it changed nothing but earlier changes are open", async () => {
    expect(await replyTo({ matches: 0, modified: true })).toMatchObject({
      ok: false,
      text: expect.stringMatching(/nichts ersetzt\. Das Speichern ist aber gescheitert/),
    });
  });

  // Ein Autosave, das während des Auftrags endet, nimmt „geändert“ zurück (document.ts markSaved).
  it("fails after a change even when the document counts as unchanged", async () => {
    expect(await replyTo({ matches: 1, modified: false })).toMatchObject({
      ok: false,
      text: expect.stringMatching(/^1-mal ersetzt\. Das Speichern ist aber gescheitert/),
    });
  });
});

describe("jobs that come together", () => {
  /** Ein Speichern, das erst endet, wenn der Test es sagt. */
  const slowSave = () => {
    const finish: (() => void)[] = [];
    const save = () => new Promise<boolean>((resolve) => finish.push(() => resolve(true)));
    return { save, finishNext: () => act(async () => finish.shift()?.()) };
  };

  it("run one after the other in the order they came, each saved before the next", async () => {
    const replaced: string[] = [];
    const { save, finishNext } = slowSave();
    await open({ matches: 1, modified: false, save, onReplace: (text) => replaced.push(text) });
    for (const text of ["Eins", "Zwei", "Drei"]) await send(text, text);
    await click("Erlauben");
    expect(replaced).toEqual(["Eins"]);
    await finishNext();
    expect(replaced).toEqual(["Eins", "Zwei"]);
    await finishNext();
    await finishNext();
    expect(replaced).toEqual(["Eins", "Zwei", "Drei"]);
    expect(TestSocket.current.replies).toMatchObject(
      ["Eins", "Zwei", "Drei"].map((id) => ({ id, ok: true, text: "1-mal ersetzt." })),
    );
  });

  it("go on after one that broke off", async () => {
    const save = vi.fn(async () => true).mockRejectedValueOnce(new Error("kaputt"));
    await open({ matches: 1, modified: false, save });
    await send("1", "Eins");
    await send("2", "Zwei");
    await click("Erlauben");
    expect(TestSocket.current.replies).toMatchObject([
      { id: "1", ok: false, text: "kaputt" },
      { id: "2", ok: true, text: "1-mal ersetzt." },
    ]);
  });

  it("do not run any more once the person has stopped the assistant", async () => {
    const replaced: string[] = [];
    const { save, finishNext } = slowSave();
    await open({ matches: 1, modified: false, save, onReplace: (text) => replaced.push(text) });
    await send("1", "Eins");
    await send("2", "Zwei");
    await click("Erlauben");
    await click("Anhalten");
    await finishNext();
    expect(replaced).toEqual(["Eins"]);
    expect(TestSocket.current.replies[1]).toMatchObject({
      ok: false,
      text: expect.stringContaining("angehalten"),
    });
  });

  it.each([
    ["came before the person stopped the assistant", ["Zwei", "Anhalten"]],
    ["came while the assistant was stopped", ["Anhalten", "Zwei"]],
  ])("do not run after “Allow again” when they %s", async (_, steps) => {
    const replaced: string[] = [];
    const { save, finishNext } = slowSave();
    await open({ matches: 1, modified: false, save, onReplace: (text) => replaced.push(text) });
    await send("Eins", "Eins");
    await click("Erlauben");
    for (const step of steps) await (step === "Anhalten" ? click(step) : send(step, step));
    await click("Wieder zulassen");
    await finishNext();
    expect(replaced).toEqual(["Eins"]);
    expect(TestSocket.current.replies[1]).toMatchObject({
      id: "Zwei",
      ok: false,
      text: expect.stringContaining("angehalten"),
    });
    await send("Drei", "Drei");
    expect(replaced).toEqual(["Eins", "Drei"]);
  });
});

describe("a question the person declines", () => {
  const ways = {
    "with the button": () => click("Ablehnen"),
    "by closing it": () => act(async () => document.querySelector("dialog")?.close()),
  };
  it.each(Object.entries(ways))("%s: neither this job nor the next one is done", async (_way, decline) => {
    const onReplace = vi.fn();
    await open({ matches: 1, modified: false, save: async () => true, onReplace });
    await send("1", "Eins");
    await decline();
    await send("2", "Zwei");
    expect(onReplace).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")?.open).toBe(false);
    expect(TestSocket.current.replies).toMatchObject(
      ["1", "2"].map((id) => ({ id, ok: false, text: expect.stringContaining("abgelehnt") })),
    );
  });
});

describe("a job that changes nothing", () => {
  it("stores no version, unless earlier changes are open", async () => {
    const save = vi.fn(async () => true);
    await replyTo({ matches: 0, modified: false, save });
    expect(save).not.toHaveBeenCalled();
    await open({ matches: 0, modified: true, save });
    await send("2", "Neu");
    expect(save).toHaveBeenCalledOnce();
  });
});

describe("a job that takes long", () => {
  const seconds = (count: number) => act(async () => void (await vi.advanceTimersByTimeAsync(count * 1_000)));
  /** Zwei Aufträge, der erste beginnt; `finish` lässt den, der gerade läuft, fertig werden. */
  const twoJobs = async () => {
    vi.useFakeTimers();
    const replaced: string[] = [];
    const saves: (() => void)[] = [];
    await open({
      matches: 1,
      modified: false,
      save: () => new Promise((resolve) => saves.push(() => resolve(true))),
      onReplace: (text) => void replaced.push(text),
    });
    await send("1", "Eins");
    await click("Erlauben");
    await send("2", "Zwei");
    return { replaced, finish: () => act(async () => saves.shift()?.()) };
  };

  it("is called open, not failed, and the next one waits until it is done", async () => {
    const { replaced, finish } = await twoJobs();
    await seconds(49);
    expect(TestSocket.current.replies).toEqual([]);
    await seconds(2);
    expect(TestSocket.current.replies).toMatchObject([
      { id: "1", ok: false, text: expect.stringMatching(/noch nicht fertig.*Ruf zuerst outline auf/) },
    ]);
    await seconds(30);
    expect(replaced).toEqual(["Eins"]);
    await finish();
    expect(replaced).toEqual(["Eins", "Zwei"]);
    await finish();
    expect(TestSocket.current.replies.slice(1)).toMatchObject([{ id: "2", ok: true }]);
  });

  it("still says that saving failed when that takes a while", async () => {
    vi.useFakeTimers();
    const save = () => new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 40_000));
    await open({ matches: 1, modified: false, save });
    await send("1", "Eins");
    await click("Erlauben");
    await seconds(41);
    expect(TestSocket.current.replies).toMatchObject([
      { id: "1", ok: false, text: expect.stringContaining("Wiederhole den Auftrag nicht") },
    ]);
  });

  it("may be tried again when it only reads", async () => {
    vi.useFakeTimers();
    await open({ matches: 1, modified: false, runBuilder: () => new Promise(() => {}) });
    await act(async () => receive({ type: "job", id: "1", command: { type: "outline" } }));
    await seconds(51);
    expect(TestSocket.current.replies).toMatchObject([
      { id: "1", ok: false, text: expect.stringContaining("Versuch es gleich noch einmal") },
    ]);
  });

  it("does not hold up the next ones for good when it never ends", async () => {
    const { replaced } = await twoJobs();
    await seconds(10);
    await send("3", "Drei");
    await seconds(109);
    expect(replaced).toEqual(["Eins"]);
    await seconds(2);
    // Der zweite kam zugleich mit dem ersten, seine Zeit ist mit um.
    expect(replaced).toEqual(["Eins", "Drei"]);
    expect(TestSocket.current.replies).toContainEqual(
      expect.objectContaining({ id: "2", ok: false, text: expect.stringContaining("nichts geändert") }),
    );
  });
});

describe("a job whose time is up", () => {
  const withdraw = (id: string) => act(async () => receive({ type: "withdraw", id }));
  const isAsking = () => document.querySelector("dialog")?.open ?? false;
  const opened = async (save = async () => true) => {
    const replaced: string[] = [];
    await open({ matches: 1, modified: false, save, onReplace: (text) => replaced.push(text) });
    return replaced;
  };

  it("is not done any more, and the question goes with the last job that waits", async () => {
    const replaced = await opened();
    await send("1", "Eins");
    await send("2", "Zwei");
    await withdraw("1");
    expect(TestSocket.current.replies).toEqual([
      {
        type: "result",
        id: "1",
        ok: false,
        text: expect.stringContaining("noch nicht zugestimmt; nichts geändert"),
      },
    ]);
    expect(isAsking()).toBe(true);
    await withdraw("2");
    expect(isAsking()).toBe(false);
    // Der nächste Auftrag fragt wieder, und nur er läuft.
    await send("3", "Drei");
    expect(isAsking()).toBe(true);
    await click("Erlauben");
    expect(replaced).toEqual(["Drei"]);
  });

  it("answers as usual when it has begun, and says so when it has not had its turn", async () => {
    const finish: (() => void)[] = [];
    const replaced = await opened(() => new Promise((resolve) => finish.push(() => resolve(true))));
    await send("1", "Eins");
    await send("2", "Zwei");
    await click("Erlauben");
    await withdraw("1");
    expect(TestSocket.current.replies).toEqual([]);
    await withdraw("2");
    await act(async () => finish.shift()?.());
    expect(TestSocket.current.replies).toMatchObject([
      {
        id: "2",
        ok: false,
        text: expect.stringContaining("nicht rechtzeitig an die Reihe; nichts geändert"),
      },
      { id: "1", ok: true, text: "1-mal ersetzt." },
    ]);
    expect(replaced).toEqual(["Eins"]);
  });

  it("does not take the question for the next job as declined when the last one closes late", async () => {
    // Der Browser meldet `close` erst in einem eigenen Schritt (HTML, „close the dialog“), happy-dom sofort.
    const closed: HTMLDialogElement[] = [];
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) {
      this.open = false;
      closed.push(this);
    });
    const replaced = await opened();
    await send("1", "Eins");
    await withdraw("1");
    await send("2", "Zwei");
    await act(async () => closed.shift()?.dispatchEvent(new Event("close")));
    expect(isAsking()).toBe(true);
    await click("Erlauben");
    expect(replaced).toEqual(["Zwei"]);
    vi.restoreAllMocks();
  });

  // Der Klick kommt vor dem Zeichnen: Zu sehen ist noch die Rückfrage, die gerade zurückgenommen wurde.
  for (const label of ["Erlauben", "Ablehnen"])
    it(`does not take a late click on „${label}“ for the answer to the next question`, async () => {
      const replaced = await opened();
      await send("1", "Eins");
      const late = buttonFor(label);
      await act(async () => {
        receive({ type: "withdraw", id: "1" });
        late?.click();
        receive({ type: "job", id: "2", command: replaceWith("Zwei") });
        late?.click();
      });
      expect(isAsking()).toBe(true);
      expect(replaced).toEqual([]);
      expect(TestSocket.current.replies).toMatchObject([{ id: "1", ok: false }]);
      await click("Erlauben");
      expect(replaced).toEqual(["Zwei"]);
    });

  it("is not done with a late consent when the withdrawal never came through", async () => {
    // Das Netz war weg, und der Browser hält den WebSocket noch für offen: weder `withdraw` noch `close`.
    vi.useFakeTimers();
    const replaced = await opened();
    await send("1", "Eins");
    // Die Frist des Servers (apps/server/src/agent/hub.ts).
    await act(async () => void (await vi.advanceTimersByTimeAsync(119_000)));
    expect(isAsking()).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    vi.useRealTimers();
    await click("Erlauben");
    expect(replaced).toEqual([]);
    expect(isAsking()).toBe(false);
  });

  it("is not done once the document is closed, even with a late consent", async () => {
    const replaced = await opened();
    await send("1", "Eins");
    await act(async () => root.render(null));
    expect(TestSocket.current.replies).toMatchObject([{ id: "1", ok: false }]);
    expect(replaced).toEqual([]);
  });

  it("is not done after the connection broke while it waited", async () => {
    const replaced = await opened();
    await send("1", "Eins");
    TestSocket.current.readyState = 3;
    await act(async () => TestSocket.current.onclose?.());
    expect(isAsking()).toBe(false);
    await click("Erlauben");
    expect(replaced).toEqual([]);
    expect(TestSocket.current.replies).toEqual([]);
  });
});

describe("a job without the connection to the others", () => {
  it("changes nothing and says why", async () => {
    const onReplace = vi.fn();
    const reply = await replyTo({ matches: 1, modified: false, connected: false, onReplace });
    expect(reply).toMatchObject({ ok: false, text: expect.stringContaining("keine Verbindung") });
    expect(onReplace).not.toHaveBeenCalled();
  });

  it("still shows the outline, without asking the person", async () => {
    await open({ matches: 1, modified: false, connected: false });
    await sendCommand("1", { type: "outline" });
    expect(TestSocket.current.replies[0]).toMatchObject({ ok: true, text: "1. Hallo" });
  });
});
