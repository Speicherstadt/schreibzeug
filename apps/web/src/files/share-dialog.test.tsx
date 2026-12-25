import type { Invite, Share } from "@schreibzeug/files-api";
import { onlineManager, QueryClient, QueryClientProvider, queryOptions } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Files, FilesProvider } from "../api/context";
import { fileKeys } from "../api/files";
import { ShareDialog } from "./share-dialog";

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
const BEN = { userId: "ben", name: "Ben Kurz", email: "ben@example.org", role: "edit" } as Share;

/** Der Server mit Freigaben und Links; `answers` sagt, ob seine Antworten auf das Ändern ankommen. */
const show = async () => {
  const state = { shares: [BEN], invites: [] as Invite[], answers: true };
  const answer = async <T,>(value: T): Promise<T> => {
    if (!state.answers) throw lost();
    return value;
  };
  const createInvite = vi.fn((_id: string, input: { role: "edit" | "view"; days: number }) => {
    const invite = {
      token: `t${state.invites.length}`,
      role: input.role,
      expiresAt: "2026-12-31T10:00:00.000Z",
    } as unknown as Invite;
    state.invites = [...state.invites, invite];
    return answer(invite);
  });
  const commands = {
    share: vi.fn((_id: string, _email: string, role: "edit" | "view") => {
      state.shares = [{ ...BEN, role }];
      return answer(state.shares);
    }),
    unshare: vi.fn(() => {
      state.shares = [];
      return answer(state.shares);
    }),
    createInvite,
    removeInvite: vi.fn((_id: string, token: string) => {
      state.invites = state.invites.filter((invite) => invite.token !== token);
      return answer(undefined);
    }),
  };
  const shares = vi.fn(async () => state.shares);
  const invites = vi.fn(async () => state.invites);
  const queries = {
    shares: (id: string) => queryOptions({ queryKey: fileKeys.shares(id), queryFn: shares }),
    invites: (id: string) => queryOptions({ queryKey: fileKeys.invites(id), queryFn: invites }),
  };
  // Wie in main.tsx: Ohne Netz scheitert eine Änderung gleich, eine Abfrage wartet.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { networkMode: "always" } },
  });
  const node = { id: "n", name: "hello.docx", kind: "file" } as unknown as Parameters<
    typeof ShareDialog
  >[0]["node"];
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <FilesProvider files={{ commands, queries } as unknown as Files}>
          <ShareDialog node={node} open onClose={() => {}} />
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
  return { state, commands, shares, invites };
};

const press = async (name: string) => {
  const button = [...document.querySelectorAll("button")].find(
    (entry) => (entry.getAttribute("aria-label") ?? entry.textContent?.trim()) === name,
  );
  if (!button) throw new Error(`Kein Knopf „${name}“`);
  await act(async () => button.click());
  await settled();
};
const choose = async (label: string, value: string) => {
  const select = document.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settled();
};
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const notes = () => [...document.querySelectorAll('[role="status"]')].map((note) => note.textContent);
/** Zurück im Fenster: TanStack Query lädt die Listen neu (query-core, focusManager.ts). */
const comeBack = async () => {
  act(() => void window.dispatchEvent(new Event("visibilitychange")));
  await settled();
};
const links = () => document.querySelectorAll("li[data-invite]").length;

describe("the share dialog", () => {
  it("makes a link with the right and the days that were chosen", async () => {
    const { commands } = await show();
    const selects = [...document.querySelectorAll("section select")] as HTMLSelectElement[];
    await choose(selects[0]?.getAttribute("aria-label") ?? "", "edit");
    await choose(selects[1]?.getAttribute("aria-label") ?? "", "30");
    await press("Link erstellen");
    expect(commands.createInvite.mock.calls).toEqual([["n", { role: "edit", days: 30 }]]);
  });

  it("makes a link at the next try after a failure", async () => {
    const { state, commands } = await show();
    state.answers = false;
    await press("Link erstellen");
    expect(alerts()).toEqual(["Der Server ist nicht erreichbar."]);
    state.answers = true;
    await press("Link erstellen");
    expect(commands.createInvite).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([]);
  });

  it("shows what the server did when only its answer was lost", async () => {
    const { state } = await show();
    state.answers = false;
    await press("Link erstellen");
    expect(links()).toBe(1);
    await press("Link löschen");
    expect(links()).toBe(0);
    await choose("Recht von Ben Kurz", "view");
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Recht von Ben Kurz"]')?.value).toBe(
      "view",
    );
    await press("Freigabe für Ben Kurz entfernen");
    expect(document.querySelectorAll("li[data-share]")).toHaveLength(0);
  });

  it("says once what failed when the lists cannot be loaded again either", async () => {
    const { state, shares, invites } = await show();
    state.answers = false;
    shares.mockRejectedValue(lost());
    invites.mockRejectedValue(lost());
    await choose("Recht von Ben Kurz", "view");
    expect(alerts()).toEqual(["Keine Antwort vom Server: Ben Kurz hat das neue Recht vielleicht schon."]);
    await press("Link erstellen");
    await press("Link erstellen");
    expect(alerts()).toEqual([
      "Keine Antwort vom Server: Ben Kurz hat das neue Recht vielleicht schon.",
      "Der Server ist nicht erreichbar.",
    ]);
  });

  it("does not call a right unchanged when only the answer was lost", async () => {
    const { state } = await show();
    state.answers = false;
    await choose("Recht von Ben Kurz", "view");
    expect(alerts()).toEqual(["Keine Antwort vom Server: Ben Kurz hat das neue Recht vielleicht schon."]);
  });

  it("calls a right unchanged when nothing went out", async () => {
    const { state } = await show();
    state.answers = false;
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await choose("Recht von Ben Kurz", "view");
    offline.mockRestore();
    expect(alerts()).toEqual(["Recht von Ben Kurz nicht geändert: Der Server ist nicht erreichbar."]);
  });

  it("says that a list from before could not be loaded again", async () => {
    const { shares, invites } = await show();
    expect(notes()).toEqual([]);
    shares.mockRejectedValue(lost());
    invites.mockRejectedValue(lost());
    await comeBack();
    const stale = "Liste nicht aktualisiert: Der Server ist nicht erreichbar.";
    // Ist die Maschine beschäftigt, kommen die Antworten später als `settled`.
    await vi.waitFor(async () => {
      await settled();
      expect(notes()).toEqual([stale, stale]);
    });
    expect(alerts()).toEqual([]);
  });

  it("does not call a link not deleted when only the answer was lost", async () => {
    const { state, invites } = await show();
    await press("Link erstellen");
    state.answers = false;
    invites.mockRejectedValue(lost());
    await press("Link löschen");
    expect(state.invites).toEqual([]);
    expect(alerts()).toHaveLength(1);
    expect(alerts().join()).not.toContain("nicht gelöscht");
  });
  it("does not call a share not taken back when only the answer was lost", async () => {
    const { state, shares } = await show();
    state.answers = false;
    shares.mockRejectedValue(lost());
    await press("Freigabe für Ben Kurz entfernen");
    expect(state.shares).toEqual([]);
    expect(alerts()).toHaveLength(1);
    expect(alerts().join()).not.toContain("nicht entfernt");
  });
  it("says without a network too that the list is not up to date", async () => {
    const { state } = await show();
    state.answers = false;
    onlineManager.setOnline(false);
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await press("Link erstellen");
    const said = notes();
    offline.mockRestore();
    onlineManager.setOnline(true);
    expect(said.join()).toContain("Liste nicht aktualisiert");
  });
  it("leaves open whether a right holds when a proxy answers instead of the server", async () => {
    const { commands, shares } = await show();
    shares.mockRejectedValue(lost());
    commands.share.mockRejectedValue(
      Object.assign(new Error("x"), { status: 504, error: { kind: "internal", message: "HTTP 504" } }),
    );
    await choose("Recht von Ben Kurz", "view");
    expect(alerts()).toEqual(["Keine Antwort vom Server: Ben Kurz hat das neue Recht vielleicht schon."]);
  });
  it("takes the message about a link away with the next action, either way", async () => {
    const { state, commands } = await show();
    await press("Link erstellen");
    commands.removeInvite.mockRejectedValueOnce(lost());
    await press("Link löschen");
    expect(alerts()).toHaveLength(1);
    await press("Link erstellen");
    expect(alerts()).toEqual([]);
    commands.createInvite.mockImplementationOnce(() => Promise.reject(lost()));
    await press("Link erstellen");
    expect(alerts()).toHaveLength(1);
    expect(state.invites).toHaveLength(2);
    await press("Link löschen");
    expect(alerts()).toEqual([]);
  });
});
