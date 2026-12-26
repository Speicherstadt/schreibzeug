import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { useSessionFile } from "./use-session-file";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "11111111-1111-4111-8111-111111111111";
const DATE = "2026-01-01T00:00:00.000Z";
const NODE = {
  id: ID,
  parentId: null,
  name: "a.docx",
  kind: "file",
  size: 1,
  version: 1,
  role: "edit",
  mime: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refused = (kind: string, status: number) => json({ error: { kind, message: "x" } }, status);

/** Das Relay: nimmt jede Verbindung an und nennt die Sitzung. */
class RelaySocket {
  static current: RelaySocket;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    RelaySocket.current = this;
    const session = { type: "schreibzeug:session", baseVersion: 1, key: "k" };
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(session) }));
  }
  send() {}
  close() {}
}

const Probe = () => {
  const opened = useSessionFile(ID, 0);
  return <>{opened.status === "ready" ? `kein Zugriff: ${opened.noAccess}` : opened.status}</>;
};

describe("eine offene Datei, deren Verbindung zum Relay endet", () => {
  const host = document.createElement("div");
  const queryErrors: unknown[] = [];
  let root: Root;
  let answer: () => Response;

  const connectionEnds = async (next: () => Response) => {
    answer = next;
    await act(async () => {
      RelaySocket.current.onclose?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  };

  beforeEach(async () => {
    queryErrors.length = 0;
    answer = () => json({ ...NODE, shared: false, createdAt: DATE, updatedAt: DATE, trashedAt: null });
    vi.stubGlobal("WebSocket", RelaySocket);
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).includes("/content") ? new Response(new Uint8Array([1])) : answer(),
    );
    const queryCache = new QueryCache({ onError: (error) => queryErrors.push(error) });
    const files = createFiles(createApiClient("http://x"), "http://x", { mode: "server" });
    root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ queryCache })}>
          <FilesProvider files={files}>
            <Probe />
          </FilesProvider>
        </QueryClientProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(host.textContent).toBe("kein Zugriff: false");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("ist ohne Zugriff, wenn der Server sie nicht mehr kennt, auch nach einem späteren Fehler", async () => {
    await connectionEnds(() => refused("not_found", 404));
    expect(host.textContent).toBe("kein Zugriff: true");
    await connectionEnds(() => refused("internal", 500));
    expect(host.textContent).toBe("kein Zugriff: true");
  });

  it("bleibt, wie sie ist, wenn ein Proxy 404 sagt, während der Server neu startet", async () => {
    await connectionEnds(() => new Response("404 page not found", { status: 404 }));
    expect(host.textContent).toBe("kein Zugriff: false");
  });

  it("meldet das Abmelden nicht an TanStack Query: Das führte sofort weg vom Dokument", async () => {
    await connectionEnds(() => refused("unauthorized", 401));
    expect(host.textContent).toBe("kein Zugriff: false");
    expect(queryErrors).toEqual([]);
  });
});
