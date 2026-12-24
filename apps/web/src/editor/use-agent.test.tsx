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

const stateWith = (modified: boolean): CoreState => ({
  ...initialCoreState,
  status: "ready",
  document: { ...initialCoreState.document, modified },
});

/** Ein offenes Dokument mit so vielen Treffern, dessen Speichern scheitert. */
const Unsaveable = ({ matches, modified }: { matches: number; modified: boolean }) => {
  const state = stateWith(modified);
  const editor = {
    store: { get: () => state },
    search: { find: () => matches, replace: () => false, replaceAll: () => {}, end: () => {} },
  } as unknown as AgentDeps["editor"];
  const { bar, dialog } = useAgent({
    fileId: "datei",
    editor,
    kind: "word",
    state,
    readOnly: false,
    save: async () => false,
    name: "hello.docx",
  });
  return (
    <>
      {bar}
      {dialog}
    </>
  );
};

/** Was der Assistent auf „Suchen und Ersetzen“ hört, nachdem die Person es erlaubt hat. */
const replyTo = async (document: { matches: number; modified: boolean }) => {
  await act(async () =>
    root.render(
      <FilesProvider files={files}>
        <Unsaveable {...document} />
      </FilesProvider>,
    ),
  );
  const command = { type: "replaceText", search: "Alt", replace: "Neu", matchCase: true };
  await act(async () => {
    void TestSocket.current.onmessage?.({ data: JSON.stringify({ type: "job", id: "1", command }) });
  });
  const allow = [...window.document.querySelectorAll("button")].find(
    ({ textContent }) => textContent === "Erlauben",
  );
  await act(async () => allow?.click());
  return TestSocket.current.replies[0];
};

beforeEach(() => {
  vi.stubGlobal("WebSocket", TestSocket);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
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
