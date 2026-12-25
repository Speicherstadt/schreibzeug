import type { AccessToken, CreateAccessToken } from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider, queryOptions } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Files, FilesProvider } from "../api/context";
import { tokenKeys } from "../api/tokens";
import { AccessTokens } from "./access-tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const lost = () => new TypeError("Failed to fetch");
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

/** Der Server mit seinen Schlüsseln; `answers` sagt, ob seine Antworten ankommen. */
const show = async () => {
  const state = { stored: [] as AccessToken[], answers: true };
  const answer = async <T,>(value: T): Promise<T> => {
    if (!state.answers) throw lost();
    return value;
  };
  const create = vi.fn((input: CreateAccessToken) => {
    const token = {
      id: `${state.stored.length}`,
      name: input.name,
      scope: input.scope,
      createdAt: "2026-12-01T10:00:00.000Z",
      lastUsedAt: null,
      expiresAt: null,
    } as unknown as AccessToken;
    state.stored = [...state.stored, token];
    return answer({ ...token, token: "geheim" });
  });
  const revoke = vi.fn((id: string) => {
    state.stored = state.stored.filter((token) => token.id !== id);
    return answer(undefined);
  });
  // Die Liste kommt an, nur die Antworten auf das Ändern nicht.
  const list = vi.fn(async () => state.stored);
  const tokens = { list: () => queryOptions({ queryKey: tokenKeys.all, queryFn: list }), create, revoke };
  const files = { tokens, mcpUrl: "https://example.org/mcp" } as unknown as Files;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <FilesProvider files={files}>
          <AccessTokens />
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
  return { state, create, list };
};

const submit = async () => {
  await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
  await settled();
};
const choose = (at: number, value: string) =>
  act(async () => {
    const select = host.querySelectorAll("select")[at] as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
const rows = () => [...host.querySelectorAll("li[data-token]")].map((row) => row.getAttribute("data-token"));
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);

describe("access tokens", () => {
  it("are made with the right and the days that were chosen", async () => {
    const { create } = await show();
    await choose(0, "read");
    await choose(1, "365");
    await submit();
    expect(create.mock.calls).toEqual([[{ name: "Claude Code", scope: "read", days: 365 }]]);
  });

  it("can be asked for again after a failure", async () => {
    const { state, create } = await show();
    state.answers = false;
    await submit();
    expect(alerts()).toEqual(["Der Server ist nicht erreichbar."]);
    state.answers = true;
    await submit();
    expect(create).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([]);
  });

  it("are listed when only the answer to making them was lost", async () => {
    const { state } = await show();
    state.answers = false;
    await submit();
    expect(rows()).toEqual(["Claude Code"]);
  });

  it("leave the list when only the answer to revoking them was lost", async () => {
    const { state } = await show();
    await submit();
    expect(rows()).toEqual(["Claude Code"]);
    state.answers = false;
    await act(async () => host.querySelector<HTMLButtonElement>("li[data-token] button")?.click());
    await settled();
    expect(rows()).toEqual([]);
  });

  it("keep one message and the list when the list cannot be loaded again either", async () => {
    const { state, list } = await show();
    state.answers = false;
    await submit();
    list.mockRejectedValue(lost());
    await submit();
    expect(alerts()).toEqual(["Der Server ist nicht erreichbar."]);
    expect(rows()).toEqual(["Claude Code"]);
  });

  it("say that the list from before could not be loaded again", async () => {
    const { list } = await show();
    list.mockRejectedValue(lost());
    // Zurück im Fenster: TanStack Query lädt neu (query-core, focusManager.ts).
    act(() => void window.dispatchEvent(new Event("visibilitychange")));
    // Ist die Maschine beschäftigt, kommt die Antwort später als `settled`.
    await vi.waitFor(async () => {
      await settled();
      expect([...host.querySelectorAll('[role="status"]')].map((note) => note.textContent)).toEqual([
        "Liste nicht aktualisiert: Der Server ist nicht erreichbar.",
      ]);
    });
  });

  it("are not called not revoked when only the answer was lost", async () => {
    const { state, list } = await show();
    await submit();
    state.answers = false;
    list.mockRejectedValue(lost());
    await act(async () => host.querySelector<HTMLButtonElement>("li[data-token] button")?.click());
    await settled();
    expect(alerts()).toEqual(["Keine Antwort vom Server: „Claude Code“ ist vielleicht schon widerrufen."]);
  });
});
